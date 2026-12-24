"""Adds the Django and FastAPI links that graphify leaves out.

Reads the Python files listed in a graphify graph.json and writes extra nodes and links beside it:
API endpoints, dependencies, Celery tasks, signals, model relations and model queries, and the tables models are stored in.
The code is parsed, never imported or run. Usage: backend.py <root> <graph.json> <output.json>
"""
import ast
import json
import os
import re
import sys
from collections import defaultdict

HTTP = ("get", "post", "put", "patch", "delete", "head", "options", "trace")
MAX_FILE_BYTES = 2_000_000
MAX_ENDPOINTS = 20_000
MAX_MOUNTS = 10

# What Django and DRF base classes answer to without the project defining a method.
GENERIC_VIEWS = {
    "ListAPIView": "get", "RetrieveAPIView": "get", "CreateAPIView": "post", "DestroyAPIView": "delete",
    "UpdateAPIView": "put patch", "ListCreateAPIView": "get post", "RetrieveUpdateAPIView": "get put patch",
    "RetrieveDestroyAPIView": "get delete", "RetrieveUpdateDestroyAPIView": "get put patch delete",
    "TemplateView": "get", "RedirectView": "get", "ListView": "get", "DetailView": "get",
    "FormView": "get post", "CreateView": "get post", "UpdateView": "get post", "DeleteView": "get post",
}
ACTIONS = {
    "list": ("GET", False), "create": ("POST", False), "retrieve": ("GET", True),
    "update": ("PUT", True), "partial_update": ("PATCH", True), "destroy": ("DELETE", True),
}
VIEWSET_BASES = {
    "ModelViewSet": tuple(ACTIONS), "ReadOnlyModelViewSet": ("list", "retrieve"),
    "ListModelMixin": ("list",), "CreateModelMixin": ("create",), "RetrieveModelMixin": ("retrieve",),
    "UpdateModelMixin": ("update", "partial_update"), "DestroyModelMixin": ("destroy",),
}
MODEL_SIGNALS = {"pre_save", "post_save", "pre_delete", "post_delete", "m2m_changed", "pre_init", "post_init"}
DJANGO_RELATIONS = {"ForeignKey", "OneToOneField", "ManyToManyField"}
FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef)
# Outside bases that make a class a Django model with a table of its own.
# What this file writes; core.mjs reads a project again when its file is older. 2: tables have columns.
OUTPUT_VERSION = 3
MODEL_BASES = {"Model", "TimeStampedModel", "SoftDeletableModel", "StatusModel", "TimeFramedModel", "PolymorphicModel", "MPTTModel", "OrderedModel"}
# Calls that are handed SQL as text.
SQL_CALLS = {"execute", "executemany", "raw", "RawSQL", "text", "read_sql", "read_sql_query"}
SQL_START = re.compile(r"\s*(\(\s*)?(SELECT|INSERT|UPDATE|DELETE|REPLACE|WITH)\b", re.IGNORECASE)
SQL_TABLES = re.compile(r"\b(?:FROM|JOIN|INTO|UPDATE)\s+[`\"]?(\w+)[`\"]?(?:\.[`\"]?(\w+)[`\"]?)?", re.IGNORECASE)


def last(expr):
    """`models.ForeignKey` -> `ForeignKey`."""
    if isinstance(expr, ast.Call):
        return last(expr.func)
    return expr.attr if isinstance(expr, ast.Attribute) else expr.id if isinstance(expr, ast.Name) else ""


def text(expr):
    return expr.value if isinstance(expr, ast.Constant) and isinstance(expr.value, str) else None


def argument(call, position, *names):
    for keyword in call.keywords:
        if keyword.arg in names:
            return keyword.value
    if position is not None and len(call.args) > position:
        return call.args[position]
    return None


def shared(a, b):
    """How many leading parts two dotted names have in common."""
    return next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))


def is_call(expr, *names):
    return isinstance(expr, ast.Call) and last(expr.func) in names


def parse(source):
    try:
        return ast.parse(source)
    except SyntaxError:
        # `except A, B:` is Python 3.14; an older parser would drop the whole file.
        return ast.parse(re.sub(rb"(?m)^([ \t]*except[ \t]+)([\w.]+(?:[ \t]*,[ \t]*[\w.]+)+)([ \t]*:)", rb"\1(\2)\3", source))


class Module:
    def __init__(self, path, tree):
        self.path, self.tree = path, tree
        parts = path[:-3].split("/")
        self.package = parts[-1] == "__init__"
        self.name = ".".join(parts[:-1] if self.package else parts)
        self.imports, self.stars, self.symbols, self.values = {}, [], {}, defaultdict(list)
        self._define(tree.body, "")
        top = {id(node) for node in tree.body}
        nodes = list(ast.walk(tree))
        # Imports inside functions count too: Django code uses them to break cycles.
        for node in sorted(nodes, key=lambda n: id(n) not in top):
            if isinstance(node, ast.Import):
                for item in node.names:
                    self.imports.setdefault(item.asname or item.name.split(".")[0],
                                            (item.name if item.asname else item.name.split(".")[0], None, 0))
            elif isinstance(node, ast.ImportFrom):
                for item in node.names:
                    if item.name == "*":
                        self.stars.append((node.module or "", node.level))
                    else:
                        self.imports.setdefault(item.asname or item.name, (node.module or "", item.name, node.level))
            elif isinstance(node, ast.Assign):
                for target in node.targets:
                    if isinstance(target, ast.Name):
                        self.values[target.id].append(node.value)
                    elif isinstance(target, ast.Attribute) and last(target.value) == "self":
                        self.values["self." + target.attr].append(node.value)
            elif isinstance(node, (ast.AnnAssign, ast.AugAssign)) and isinstance(node.target, ast.Name) and node.value:
                self.values[node.target.id].append(node.value)

    def _define(self, body, prefix):
        for node in body:
            if isinstance(node, (ast.ClassDef, *FUNCTIONS)):
                self.symbols[prefix + node.name] = node
                if isinstance(node, ast.ClassDef):
                    self._define(node.body, prefix + node.name + ".")
            elif isinstance(node, (ast.If, ast.Try)):
                self._define(node.body + node.orelse, prefix)


class Project:
    def __init__(self, root, graph, outside=None):
        # Models from packages outside the project, named by the person: class or dotted path -> table.
        self.outside = {str(k): str(v) for k, v in (outside or {}).items() if k and v}
        self.ids, self.file_ids, self.communities = {}, {}, {}
        self.modules, self.by_tail = {}, defaultdict(list)
        self.nodes, self.links, self.skipped = {}, {}, 0
        self.calls, self.tasks, self.url_names = [], {}, {}
        files = set()
        for node in graph["nodes"]:
            path = node.get("source_file") or ""
            if not path.endswith(".py"):
                continue
            files.add(path)
            self.communities[node["id"]] = node.get("community")
            # graphify adds folders to the label when several files share a name.
            if path.endswith(node.get("label") or "/") and node.get("source_location") == "L1":
                self.file_ids[path] = node["id"]
            else:
                self.ids.setdefault((path, str(node.get("source_location") or "")), node["id"])
        for path in sorted(files):
            full = os.path.realpath(os.path.join(root, path))
            try:
                if not full.startswith(root + os.sep) or os.path.getsize(full) > MAX_FILE_BYTES:
                    continue
                with open(full, "rb") as file:
                    module = Module(path, parse(file.read()))
            except (OSError, SyntaxError, ValueError, RecursionError):
                self.skipped += 1
                continue
            self.modules[path] = module
            self.by_tail[module.name.rsplit(".", 1)[-1]].append(module)
        self.classes = defaultdict(list)
        self.tables = {}
        for module in self.modules.values():
            for name, node in module.symbols.items():
                if isinstance(node, ast.ClassDef):
                    self.classes[node.name].append((module, name))
                    for item in node.body:
                        if isinstance(item, ast.Assign) and last(item.targets[0]) == "__tablename__" and text(item.value):
                            self.tables[text(item.value)] = (module, name)

    # --- names -------------------------------------------------------------------------------

    def module(self, name, near, level=0):
        """The project file a dotted name means, seen from `near`; source roots are not known."""
        if level:
            base = near.name.split(".") if near.package else near.name.split(".")[:-1]
            base = base[: len(base) - level + 1]
            name = ".".join([*base, name] if name else base)
            return next((m for m in self.by_tail.get(name.rsplit(".", 1)[-1], ()) if m.name == name), None)
        if not name:
            return None
        found = [m for m in self.by_tail.get(name.rsplit(".", 1)[-1], ()) if ("." + m.name).endswith("." + name)]
        here = near.name.split(".")
        return max(found, key=lambda m: (shared(m.name.split("."), here), -len(m.name)), default=None)

    def lookup(self, module, name, depth=0):
        """(module, symbol) for something defined, (module, None) for a module, or None."""
        if depth > 6:
            return None
        if name in module.symbols or name in module.values:
            return module, name
        if name in module.imports:
            source, item, level = module.imports[name]
            target = self.module(source, module, level)
            if item is None:
                return (target, None) if target else None
            if target and target is not module:
                found = self.lookup(target, item, depth + 1)
                if found:
                    return found
            inner = self.module(f"{source}.{item}" if source else item, module, level)
            return (inner, None) if inner else None
        for source, level in module.stars:
            target = self.module(source, module, level)
            found = target and target is not module and self.lookup(target, name, depth + 1)
            if found:
                return found
        return None

    def resolve(self, module, expr):
        if isinstance(expr, ast.Name):
            return self.lookup(module, expr.id)
        if isinstance(expr, ast.Attribute):
            base = self.resolve(module, expr.value)
            if not base:
                # `import a.b` binds `a`; find `a.b` itself.
                dotted = self.dotted(expr)
                if dotted and dotted.split(".")[0] in module.imports:
                    inner = self.module(dotted, module)
                    return (inner, None) if inner else None
                return None
            owner, name = base
            if name is None:
                inner = self.module(f"{owner.name}.{expr.attr}", owner)
                return self.lookup(owner, expr.attr) or ((inner, None) if inner else None)
            if f"{name}.{expr.attr}" in owner.symbols:
                return owner, f"{name}.{expr.attr}"
        return None

    def dotted(self, expr):
        if isinstance(expr, ast.Name):
            return expr.id
        base = self.dotted(expr.value) if isinstance(expr, ast.Attribute) else None
        return f"{base}.{expr.attr}" if base else None

    def by_path(self, dotted, near):
        """`orders.tasks.send` written as a string."""
        module, _, name = dotted.rpartition(".")
        target = self.module(module, near)
        return self.lookup(target, name) if target else None

    def node(self, found):
        return found[0].symbols.get(found[1]) if found and found[1] else None

    def id(self, found):
        node = self.node(found)
        return self.ids.get((found[0].path, f"L{node.lineno}")) if node else None

    def bases(self, found, seen=None):
        """Project classes first-to-last, then the names of outside bases."""
        seen = seen if seen is not None else set()
        node = self.node(found)
        if not isinstance(node, ast.ClassDef) or (found[0].path, found[1]) in seen:
            return [], []
        seen.add((found[0].path, found[1]))
        own, outside = [found], []
        for base in node.bases:
            base = base.value if isinstance(base, ast.Subscript) else base
            parent = self.resolve(found[0], base)
            if isinstance(self.node(parent), ast.ClassDef):
                more, names = self.bases(parent, seen)
                own += more
                outside += names
            else:
                outside.append(last(base))
        return own, outside

    def method(self, found, name):
        return next(((m, f"{c}.{name}") for m, c in self.bases(found)[0] if f"{c}.{name}" in m.symbols), None)

    def string(self, module, expr, depth=0):
        """A string's value, with `{name}` where it is only known when the app runs."""
        if text(expr) is not None:
            return text(expr)
        if depth > 5 or expr is None:
            return "" if expr is None else "{…}"
        if isinstance(expr, ast.JoinedStr):
            return "".join(self.string(module, p.value if isinstance(p, ast.FormattedValue) else p, depth + 1) for p in expr.values)
        if isinstance(expr, ast.BinOp) and isinstance(expr.op, ast.Add):
            return self.string(module, expr.left, depth + 1) + self.string(module, expr.right, depth + 1)
        found = self.resolve(module, expr)
        if found and found[1] in found[0].values:
            return self.string(found[0], found[0].values[found[1]][-1], depth + 1)
        name = last(expr)
        if isinstance(expr, ast.Attribute):  # settings.API_PREFIX
            values = {text(v) for m in self.modules.values() for v in m.values.get(name, ()) if text(v) is not None}
            if len(values) == 1:
                return values.pop()
        return "{" + (name or "…") + "}"

    # --- output ------------------------------------------------------------------------------

    def link(self, source, target, relation, module, line, context=""):
        if source and target and source != target:
            self.links.setdefault((source, target, relation), {
                "source": source, "target": target, "relation": relation, "confidence": "EXTRACTED",
                "context": context, "source_file": module.path, "source_location": f"L{line}", "weight": 1.0})

    def endpoint(self, method, path, handler, module, line, prefix=False):
        target = self.id(handler)
        if not target or len(self.nodes) >= MAX_ENDPOINTS:
            return
        path = re.sub(r"/{2,}", "/", "/" + path)
        label = f"{method} {path}"
        key = f"endpoint:{label}"
        # The same address can be declared by several services in one repository.
        if key in self.nodes and self.nodes[key]["source_file"] != module.path:
            key += f"@{module.path}"
        self.nodes.setdefault(key, {
            "id": key, "label": label, "file_type": "code", "source_file": module.path, "source_location": f"L{line}",
            "community": self.communities.get(target), "_callable": True, "_origin": "backend", **({"_prefix": True} if prefix else {})})
        self.link(key, target, "routes_to", module, line)

    # --- FastAPI -----------------------------------------------------------------------------

    def fastapi(self):
        own, parents, routes = {}, defaultdict(list), []

        def key(module, expr):
            found = self.resolve(module, expr)
            if found and found[1]:
                return found[0].path, found[1]
            return (module.path, last(expr)) if isinstance(expr, ast.Name) else None

        for module in self.modules.values():
            for name, values in module.values.items():
                for value in values:
                    if is_call(value, "FastAPI", "APIRouter"):
                        own[module.path, name] = self.string(module, argument(value, None, "prefix"))
            for node in ast.walk(module.tree):
                if is_call(node, "include_router") and isinstance(node.func, ast.Attribute):
                    child, parent = argument(node, 0, "router"), key(module, node.func.value)
                    child = child is not None and key(module, child)
                    if child and parent:
                        parents[child].append((parent, self.string(module, argument(node, None, "prefix"))))
                elif is_call(node, "add_api_route") and isinstance(node.func, ast.Attribute):
                    view = argument(node, 1, "endpoint")
                    methods = argument(node, None, "methods")
                    names = [text(m) for m in methods.elts if text(m)] if isinstance(methods, (ast.List, ast.Tuple, ast.Set)) else ["GET"]
                    found = view is not None and self.resolve(module, view)
                    if found:
                        routes.append((key(module, node.func.value), names, argument(node, 0, "path"), found, module, node.lineno))
            for name, node in module.symbols.items():
                for mark in node.decorator_list if isinstance(node, FUNCTIONS) else ():
                    if not isinstance(mark, ast.Call) or not isinstance(mark.func, ast.Attribute):
                        continue
                    verb, path = mark.func.attr, argument(mark, 0, "path")
                    if verb not in (*HTTP, "api_route", "websocket") or path is None:
                        continue
                    owner = key(module, mark.func.value)
                    if owner not in own and not (text(path) or "x").startswith("/"):
                        continue
                    methods = argument(mark, None, "methods")
                    if verb == "api_route" and isinstance(methods, (ast.List, ast.Tuple, ast.Set)):
                        names = [text(m) for m in methods.elts if text(m)]
                    else:
                        names = ["WS" if verb == "websocket" else "GET" if verb == "api_route" else verb.upper()]
                    routes.append((owner, names, path, (module, name), module, mark.lineno))
                    for extra in ast.walk(mark):
                        if is_call(extra, "Depends", "Security") and extra.args:
                            self.link(self.id((module, name)), self.id(self.resolve(module, extra.args[0])), "depends_on", module, extra.lineno)

        def prefixes(router, seen=()):
            if router in seen:
                return []
            mounts = [before + prefix for parent, prefix in parents.get(router, ()) for before in prefixes(parent, (*seen, router))]
            return [m + own.get(router, "") for m in (mounts or [""])][:MAX_MOUNTS]

        for owner, methods, path, handler, module, line in routes:
            for prefix in dict.fromkeys(prefixes(owner)):
                for method in methods:
                    self.endpoint(method.upper(), prefix + self.string(module, path), handler, module, line)

    def dependencies(self):
        for module in self.modules.values():
            for name, node in module.symbols.items():
                if not isinstance(node, FUNCTIONS):
                    continue
                source, args = self.id((module, name)), node.args
                for value in (*args.defaults, *(d for d in args.kw_defaults if d)):
                    self.depends(source, module, value, None)
                for arg in (*args.posonlyargs, *args.args, *args.kwonlyargs):
                    self.depends(source, module, arg.annotation, arg.annotation)

    # `used` is where the function asks for it; an alias such as CurrentUser is written elsewhere.
    def depends(self, source, module, expr, annotation, used=None, depth=0):
        used = used or (module, getattr(expr, "lineno", 0))
        if expr is None or depth > 3:
            return
        if is_call(expr, "Depends", "Security"):
            target = expr.args[0] if expr.args else None
            if target is not None:
                self.link(source, self.id(self.resolve(module, target)), "depends_on", *used)
        elif isinstance(expr, ast.Subscript) and last(expr.value) == "Annotated" and isinstance(expr.slice, ast.Tuple):
            for item in expr.slice.elts[1:]:
                if is_call(item, "Depends", "Security") and not item.args:
                    self.link(source, self.id(self.resolve(module, expr.slice.elts[0])), "depends_on", *used)
                self.depends(source, module, item, annotation, used, depth + 1)
        elif annotation is not None and isinstance(expr, (ast.Name, ast.Attribute)):  # CurrentUser = Annotated[...]
            found = self.resolve(module, expr)
            for value in found[0].values.get(found[1], ()) if found else ():
                self.depends(source, found[0], value, annotation, used, depth + 1)

    # --- Route tables ------------------------------------------------------------------------

    def tables_of_routes(self):
        """`{("GET", "/v1/status"): status}` or `{"GET /v1/status": status}`, as AWS Lambda handlers write it."""
        for module in self.modules.values():
            for node in ast.walk(module.tree):
                for key, value in zip(node.keys, node.values) if isinstance(node, ast.Dict) else ():
                    if isinstance(key, ast.Tuple) and len(key.elts) == 2:
                        method, path = text(key.elts[0]), self.string(module, key.elts[1])
                    else:
                        method, _, path = (text(key) or "").partition(" ")
                    if not method or method.lower() not in (*HTTP, "any") or not path.startswith("/"):
                        continue
                    found = self.resolve(module, value) if isinstance(value, (ast.Name, ast.Attribute)) else None
                    if isinstance(self.node(found), (ast.ClassDef, *FUNCTIONS)):
                        # `/v1/component/` in such a table takes whatever follows it.
                        self.endpoint(method.upper(), path, found, module, key.lineno, prefix=len(path) > 1 and path.endswith("/"))

    # --- Django URLs -------------------------------------------------------------------------

    def django(self):
        included = set()
        for module in self.modules.values():
            for node in ast.walk(module.tree):
                if is_call(node, "include"):
                    target = self.included(module, node)
                    if isinstance(target, Module):
                        included.add(target.path)
            # `from .orders import urlpatterns as order_urls` joined into this module's own list.
            for value in module.values.get("urlpatterns", ()):
                for node in ast.walk(value):
                    found = self.resolve(module, node) if isinstance(node, (ast.Name, ast.Attribute)) else None
                    if found and found[0] is not module:
                        included.add(found[0].path)
        for module in self.modules.values():
            if "urlpatterns" in module.values and module.path not in included:
                self.urls(module, "", ())

    def included(self, module, call):
        target = argument(call, 0, "arg")
        target = target.elts[0] if isinstance(target, ast.Tuple) and target.elts else target
        if text(target) is not None:
            return self.module(text(target), module)
        found = self.resolve(module, target) if isinstance(target, (ast.Name, ast.Attribute)) else None
        return found[0] if found and found[1] is None else target

    def urls(self, module, prefix, seen):
        if module.path not in seen:
            for value in module.values.get("urlpatterns", ()):
                self.patterns(module, value, prefix, (*seen, module.path))

    def patterns(self, module, expr, prefix, seen, depth=0):
        if depth > 12 or expr is None:
            return
        again = lambda item: self.patterns(module, item, prefix, seen, depth + 1)
        if isinstance(expr, (ast.List, ast.Tuple)):
            for item in expr.elts:
                again(item)
        elif isinstance(expr, ast.Starred):
            again(expr.value)
        elif isinstance(expr, ast.BinOp):
            again(expr.left)
            again(expr.right)
        elif isinstance(expr, ast.Attribute) and expr.attr == "urls":
            self.router(module, expr.value, prefix)
        elif isinstance(expr, ast.Name):
            found = self.lookup(module, expr.id)
            for value in found[0].values.get(found[1], ()) if found and found[1] else ():
                self.patterns(found[0], value, prefix, seen, depth + 1)
        elif is_call(expr, "path", "re_path", "url"):
            view = argument(expr, 1, "view")
            here = prefix + self.route(self.string(module, argument(expr, 0, "route", "regex")), last(expr.func) != "path")
            if is_call(view, "include"):
                target, given = self.included(module, view), argument(view, 0, "arg")
                space = text(argument(view, 1, "namespace"))
                if not space and isinstance(given, ast.Tuple) and len(given.elts) > 1:
                    space = text(given.elts[1])
                if not space and isinstance(target, Module) and target.values.get("app_name"):
                    space = text(target.values["app_name"][-1])
                if space:
                    seen = (*seen, ":" + space)  # no file path starts with a colon
                if isinstance(target, Module):
                    self.urls(target, here, seen)
                else:
                    self.patterns(module, target, here, seen, depth + 1)
            elif view is not None:
                self.view(module, view, here, expr.lineno)
                if text(argument(expr, 3, "name")):
                    spaces = [item[1:] for item in seen if item.startswith(":")]
                    self.url_names.setdefault(":".join([*spaces, text(argument(expr, 3, "name"))]), here)
        elif isinstance(expr, ast.Call):  # i18n_patterns(...), format_suffix_patterns(...)
            for item in expr.args:
                again(item)

    def route(self, value, regex):
        if not regex:
            return re.sub(r"<(?:[^:<>]+:)?([^<>]+)>", r"{\1}", value)
        value = re.sub(r"\(\?P<(\w+)>(?:[^()\\]|\\.|\([^()]*\))*\)", r"{\1}", value)
        return re.sub(r"\\([./-])", r"\1", value.replace("^", "").replace("\\Z", "").replace("$", "")).replace("/?", "/")

    def view(self, module, expr, path, line):
        while isinstance(expr, ast.Call) and last(expr.func) != "as_view":  # login_required(view), cache_page(60)(view)
            if not expr.args:
                return
            expr = expr.args[-1]
        if isinstance(expr, ast.Call):
            found, mapping = self.resolve(module, expr.func.value), argument(expr, 0, "actions")
            if not isinstance(self.node(found), ast.ClassDef):
                return
            if isinstance(mapping, ast.Dict):
                pairs = [(text(k), text(v)) for k, v in zip(mapping.keys, mapping.values)]
                for verb, action in pairs:
                    if verb and action:
                        self.endpoint(verb.upper(), path, self.method(found, action) or found, module, line)
                return
            own, outside = self.bases(found)
            verbs = {v for v in HTTP if v not in ("head", "options", "trace") and self.method(found, v)}
            verbs |= {v for name in outside for v in GENERIC_VIEWS.get(name, "").split()}
            for verb in sorted(verbs):
                self.endpoint(verb.upper(), path, self.method(found, verb) or found, module, line)
            if not verbs:
                self.endpoint("ANY", path, found, module, line)
            return
        found = self.resolve(module, expr)
        node = self.node(found)
        if isinstance(node, FUNCTIONS):
            for verb in self.allowed(node) or ["ANY"]:
                self.endpoint(verb, path, found, module, line)

    def allowed(self, node):
        for mark in node.decorator_list:
            name = last(mark)
            if name in ("require_GET", "require_safe"):
                return ["GET"]
            if name == "require_POST":
                return ["POST"]
            if name in ("api_view", "require_http_methods"):
                methods = argument(mark, 0, "http_method_names", "request_method_list") if isinstance(mark, ast.Call) else None
                return [text(m).upper() for m in methods.elts if text(m)] if isinstance(methods, (ast.List, ast.Tuple)) else ["GET"]
        return None

    def router(self, module, expr, prefix):
        wanted = self.resolve(module, expr)
        if not wanted or not wanted[1]:
            return
        for source in self.modules.values():
            for node in ast.walk(source.tree):
                if not is_call(node, "register") or not isinstance(node.func, ast.Attribute):
                    continue
                # `register(r"x", XViewSet)`, or `register(prefix=r"x", viewset=XViewSet)`.
                named, viewset = argument(node, 0, "prefix"), argument(node, 1, "viewset")
                if named is None or viewset is None or self.resolve(source, node.func.value) != wanted:
                    continue
                found = self.resolve(source, viewset)
                if isinstance(self.node(found), ast.ClassDef):
                    self.viewset(found, prefix + self.route(self.string(source, named), True) + "/", source, node.lineno)

    def viewset(self, found, path, module, line):
        own, outside = self.bases(found)
        lookup = "pk"
        for owner, name in reversed(own):
            for item in owner.symbols[name].body:
                if isinstance(item, ast.Assign) and last(item.targets[0]) in ("lookup_field", "lookup_url_kwarg") and text(item.value):
                    lookup = text(item.value)
        actions = {a for name in outside for a in VIEWSET_BASES.get(name, ())} | {a for a in ACTIONS if self.method(found, a)}
        for action in ACTIONS:
            if action in actions:
                verb, detail = ACTIONS[action]
                self.endpoint(verb, path + (f"{{{lookup}}}/" if detail else ""), self.method(found, action) or found, module, line)
        for owner, name in own:
            for item in owner.symbols[name].body:
                for mark in item.decorator_list if isinstance(item, FUNCTIONS) else ():
                    # DRF before 3.9 said `@list_route` and `@detail_route` for `@action(detail=False)` and `(detail=True)`.
                    if not is_call(mark, "action", "list_route", "detail_route"):
                        continue
                    detail, methods, url = (argument(mark, None, key) for key in ("detail", "methods", "url_path"))
                    verbs = [text(m).upper() for m in methods.elts if text(m)] if isinstance(methods, (ast.List, ast.Tuple)) else ["GET"]
                    on_one = last(mark.func) == "detail_route" or (isinstance(detail, ast.Constant) and detail.value)
                    where = path + (f"{{{lookup}}}/" if on_one else "")
                    for verb in verbs:
                        self.endpoint(verb, where + (self.route(self.string(owner, url), True) if url is not None else item.name) + "/",
                                      (owner, f"{name}.{item.name}"), owner, item.lineno)

    # --- models, tasks and signals -----------------------------------------------------------

    def model(self, module, expr, current=None):
        """The model a relation or signal names, as a class or as a string."""
        name = text(expr)
        if name is None and (last(expr) == "AUTH_USER_MODEL" or is_call(expr, "get_user_model")):
            name = next((text(v) for m in self.modules.values() for v in m.values.get("AUTH_USER_MODEL", ()) if text(v)), None)
        if name is None:
            found = self.resolve(module, expr) if isinstance(expr, (ast.Name, ast.Attribute)) else None
            return found if isinstance(self.node(found), ast.ClassDef) else None
        if name == "self":
            return current
        app, _, label = name.rpartition(".")
        found = self.classes.get(label, [])
        if app:
            found = [c for c in found if app.split(".")[-1] in c[0].name.split(".")]
            # Several apps can hold the name in tests or serializers; the models file is the one meant.
            return min(found, key=lambda c: "model" not in c[0].name, default=None)
        here = [c for c in found if c[0] is module] or [c for c in found if os.path.dirname(c[0].path) == os.path.dirname(module.path)]
        return (here or (found if len(found) == 1 else [None]))[0]

    def is_table(self, found):
        node = self.node(found)
        return isinstance(node, ast.ClassDef) and (found in self.tables.values() or any(k.arg == "table" for k in node.keywords))

    # --- tables -------------------------------------------------------------------------------

    def table(self, name, module, line, owner=None):
        """A database table, kept beside the first code that names it."""
        key = f"table:{name}"
        if key not in self.nodes and len(self.nodes) < MAX_ENDPOINTS:
            self.nodes[key] = {"id": key, "label": name, "file_type": "table", "source_file": module.path, "source_location": f"L{line}",
                               "community": self.communities.get(owner), "_origin": "table"}
        return key if key in self.nodes else None

    def django_shaped(self, found):
        """A model on a base from outside the project, as a company package's `CommonModel`: it or a project class it is
        built on has `Meta.db_table`, or a field of Django's `models` (`models.CharField`), which forms and serializers do not."""
        for module, name in self.bases(found)[0]:
            node = self.node((module, name))
            django = module.imports.get("models", (None, None))[:2] == ("django.db", "models")
            for item in node.body:
                if isinstance(item, ast.ClassDef) and item.name == "Meta":
                    if any(isinstance(i, ast.Assign) and isinstance(i.targets[0], ast.Name) and i.targets[0].id == "db_table" and text(i.value) for i in item.body):
                        return True
                    continue
                value = getattr(item, "value", None) if isinstance(item, (ast.Assign, ast.AnnAssign)) else None
                func = value.func if isinstance(value, ast.Call) else None
                if django and isinstance(func, ast.Attribute) and isinstance(func.value, ast.Name) and func.value.id == "models" and (func.attr.endswith("Field") or func.attr in self.RELATIONS):
                    return True
        return False

    @staticmethod
    def app_of(path):
        """Django names a table after the app that holds the models module: `shop/models/order.py` is `shop`."""
        folders = path.split("/")[:-1]
        if "models" in folders:
            folders = folders[:len(folders) - 1 - folders[::-1].index("models")]
        return folders[-1] if folders else None

    def stored(self):
        made = []
        for module in self.modules.values():
            for name, node in module.symbols.items():
                owner = self.id((module, name)) if isinstance(node, ast.ClassDef) else None
                if not owner:
                    continue
                named = next((i for i in node.body if isinstance(i, ast.Assign) and last(i.targets[0]) == "__tablename__" and text(i.value)), None)
                if named:
                    table, line = text(named.value), named.lineno
                else:
                    if not MODEL_BASES & set(self.bases((module, name))[1]) and not self.django_shaped((module, name)):
                        continue
                    meta = next((i for i in node.body if isinstance(i, ast.ClassDef) and i.name == "Meta"), None)
                    options = {i.targets[0].id: i.value for i in (meta.body if meta else ()) if isinstance(i, ast.Assign) and isinstance(i.targets[0], ast.Name)}
                    if any(isinstance(options.get(k), ast.Constant) and options[k].value is True for k in ("abstract", "proxy")):
                        continue
                    app = text(options.get("app_label")) or self.app_of(module.path)
                    table = text(options.get("db_table")) or (f"{app}_{node.name.lower()}" if app else None)
                    line = options["db_table"].lineno if text(options.get("db_table")) else node.lineno
                if table:
                    key = self.table(table, module, line, owner)
                    self.link(owner, key, "stored_in", module, line)
                    if key:
                        made.append(((module, name), key, bool(named)))
        self.columns(made)

    # --- columns, read from the model -----------------------------------------------------------

    # What each outside base adds; a project base is read like the model itself.
    BASE_COLUMNS = {"TimeStampedModel": [("created", "DateTimeField"), ("modified", "DateTimeField")], "SoftDeletableModel": [("is_removed", "BooleanField")],
                    "StatusModel": [("status", "StatusField"), ("status_changed", "MonitorField")], "TimeFramedModel": [("start", "DateTimeField"), ("end", "DateTimeField")]}
    RELATIONS = {"ForeignKey", "OneToOneField", "ParentalKey", "TreeForeignKey"}
    MAX_COLUMNS = 200

    def columns(self, made):
        """Each model's columns on its table: name, type, primary key, and the table.column a foreign key points to; foreign keys also as links."""
        tables = {(found[0].path, found[1]): key for found, key, _ in made}
        for found, key, alchemy in made:
            listed, refs = [], []
            classes, outside = self.bases(found)
            for one in reversed(classes):
                node = self.node(one)
                for item in node.body if isinstance(node, ast.ClassDef) else ():
                    target = item.targets[0] if isinstance(item, ast.Assign) and len(item.targets) == 1 else item.target if isinstance(item, ast.AnnAssign) else None
                    value = getattr(item, "value", None)
                    if not isinstance(target, ast.Name) or not isinstance(value, ast.Call):
                        continue
                    kind = last(value.func)
                    if alchemy and kind in ("Column", "mapped_column"):
                        named = text(value.args[0]) if value.args else None
                        kinds = [a for a in value.args if not text(a) and not is_call(a, "ForeignKey")]
                        ref = next((text(a.args[0]) for a in value.args if is_call(a, "ForeignKey") and a.args and text(a.args[0])), None)
                        pk = isinstance(argument(value, None, "primary_key"), ast.Constant) and argument(value, None, "primary_key").value is True
                        listed.append([named or target.id, last(kinds[0]) if kinds else (ast.unparse(item.annotation) if isinstance(item, ast.AnnAssign) else ""), pk, ref])
                        continue
                    if not kind.endswith("Field") and kind not in self.RELATIONS or kind in ("ManyToManyField", "GenericRelation", "ParentalManyToManyField"):
                        continue
                    pk = isinstance(argument(value, None, "primary_key"), ast.Constant) and argument(value, None, "primary_key").value is True
                    column = text(argument(value, None, "db_column"))
                    ref = None
                    if kind in self.RELATIONS:
                        to = self.model(one[0], argument(value, 0, "to"), one) if argument(value, 0, "to") is not None else None
                        to_key = tables.get((to[0].path, to[1])) if to else None
                        to_field = text(argument(value, None, "to_field")) or "id"
                        if to_key:
                            ref = f"{self.nodes[to_key]['label']}.{to_field}"
                            refs.append((to_key, f"{column or target.id + '_id'} → {to_field}", item.lineno, one[0]))
                        column = column or f"{target.id}_id"
                    size = argument(value, None, "max_length")
                    listed.append([column or target.id, kind + (f"({size.value})" if isinstance(size, ast.Constant) else ""), pk, ref])
            if not alchemy:
                for base in outside:
                    listed[:0] = [[name, kind, False, None] for name, kind in self.BASE_COLUMNS.get(base, ())]
                if not any(column[2] for column in listed):
                    listed.insert(0, ["id", "AutoField", True, None])
            # A field written again in a subclass is the one kept.
            seen, kept = set(), []
            for column in reversed(listed):
                if column[0] not in seen:
                    seen.add(column[0])
                    kept.append(column)
            kept.reverse()
            if kept:
                self.nodes[key]["columns"] = kept[:self.MAX_COLUMNS]
            for to_key, context, line, module in refs:
                if to_key != key:
                    self.link(key, to_key, "references", module, line, context)

    def code(self):
        signals, sent = defaultdict(list), []
        named = {}
        for module in self.modules.values():
            for name, node in module.symbols.items():
                for mark in node.decorator_list if isinstance(node, FUNCTIONS) else ():
                    if is_call(mark, "task", "shared_task"):
                        label = text(argument(mark, None, "name"))
                        if label:
                            named[label] = (module, name)
                        if self.id((module, name)):
                            self.tasks[label or f"{module.name}.{name}"] = self.id((module, name))
                    if is_call(mark, "receiver") and mark.args:
                        items = mark.args[0].elts if isinstance(mark.args[0], (ast.List, ast.Tuple)) else [mark.args[0]]
                        for item in items:
                            self.receiver(signals, module, item, argument(mark, None, "sender"), (module, name), mark.lineno)

        def task(module, value):
            return named.get(value) or self.by_path(value, module)

        def visit(module, node, scope, owner):
            for child in ast.iter_child_nodes(node):
                here, inside = scope, owner
                if isinstance(child, (ast.ClassDef, *FUNCTIONS)):
                    path = f"{inside}.{child.name}" if inside else child.name
                    if module.symbols.get(path) is child:
                        here, inside = self.id((module, path)) or scope, path
                self.inspect(module, child, here, inside, task, signals, sent)
                visit(module, child, here, inside)

        for module in self.modules.values():
            visit(module, module.tree, None, "")
        for source, signal, module, line in sent:
            for handler in signals.get(signal, ()):
                self.link(source, self.id(handler), "sends_signal", module, line, signal[1])

    def receiver(self, signals, module, signal, sender, handler, line):
        found = self.resolve(module, signal)
        if found and found[1]:
            signals[found[0].path, found[1]].append(handler)
        if sender is not None:
            self.link(self.id(self.model(module, sender)), self.id(handler), "triggers", module, line, last(signal))

    def outside_table(self, module, node):
        """The table of a model imported from outside the project, when the person named it."""
        if isinstance(node, ast.Name) and node.id in module.imports:
            source, item, level = module.imports[node.id]
            if item is None or level or self.lookup(module, node.id):
                return None
            return self.outside.get(f"{source}.{item}") or self.outside.get(item)
        if isinstance(node, ast.Attribute) and isinstance(node.ctx, ast.Load):
            dotted = self.dotted(node)
            head = dotted.split(".")[0] if dotted else None
            if head in module.imports and not self.resolve(module, node):
                source, item, _ = module.imports[head]
                full = ".".join(part for part in (source, item, *dotted.split(".")[1:]) if part)
                return self.outside.get(full) or self.outside.get(dotted)
        return None

    def inspect(self, module, node, scope, owner, task, signals, sent):
        if scope and self.outside and isinstance(node, (ast.Name, ast.Attribute)):
            table = self.outside_table(module, node)
            if table:
                self.link(scope, self.table(table, module, node.lineno, scope), "queries", module, node.lineno, "외부 모델")
        if isinstance(node, ast.Attribute) and node.attr in ("objects", "_default_manager", "_base_manager"):
            found = self.resolve(module, node.value)
            if isinstance(self.node(found), ast.ClassDef):
                self.link(scope, self.id(found), "queries", module, node.lineno)
        elif isinstance(node, ast.Dict):
            for key, value in zip(node.keys, node.values):  # CELERY_BEAT_SCHEDULE
                if text(key) == "task" and text(value) and "." in text(value):
                    self.link(self.file_ids.get(module.path), self.id(task(module, text(value))), "schedules", module, value.lineno)
        if not isinstance(node, ast.Call):
            return
        name, line = last(node.func), node.lineno
        base = node.func.value if isinstance(node.func, ast.Attribute) else None
        sql = self.string(module, node.args[0]) if scope and name in SQL_CALLS and node.args else ""
        if SQL_START.match(sql):  # `text("Moved from the old page")` is no query
            for found in SQL_TABLES.finditer(sql):
                self.link(scope, self.table(found[2] or found[1], module, line, scope), "queries", module, line)
        if scope and base is not None and name in (*HTTP, "request") and (node.args or node.keywords):
            self.request(module, node, name, scope)
        if base is not None and name in ("delay", "apply_async", "s", "si", "signature"):
            found = self.resolve(module, base)
            marks = [last(m) for m in getattr(self.node(found), "decorator_list", ())]
            if self.node(found) and (name in ("delay", "apply_async") or "task" in marks or "shared_task" in marks):
                self.link(scope, self.id(found), "enqueues", module, line)
        elif name == "send_task" and node.args and text(node.args[0]):
            target = self.id(task(module, text(node.args[0])))
            self.link(scope, target, "enqueues", module, line)
            if scope and not target:
                self.calls.append({"source": scope, "kind": "task", "name": text(node.args[0]), "source_file": module.path, "source_location": f"L{line}"})
        elif name in ("add_task", "on_commit") and node.args:
            self.link(scope, self.id(self.resolve(module, node.args[0])), "enqueues", module, line)
        elif base is not None and name == "connect" and node.args:
            handler = self.resolve(module, argument(node, 0, "receiver"))
            known = self.resolve(module, base)
            if self.node(handler) and (last(base) in MODEL_SIGNALS or (known and known[1])):
                self.receiver(signals, module, base, argument(node, 1, "sender"), handler, line)
        elif base is not None and name in ("send", "send_robust", "asend"):
            known = self.resolve(module, base)
            if known and known[1]:
                sent.append((scope, (known[0].path, known[1]), module, line))
        elif name in DJANGO_RELATIONS or name in ("relationship", "Relationship"):
            current = (module, owner) if isinstance(module.symbols.get(owner), ast.ClassDef) else None
            target = argument(node, 0, "to", "argument") if node.args or node.keywords else None
            if current and target is not None:
                found = self.model(module, target, current)
                if not found and text(target):
                    found = self.tables.get(text(target).rpartition(".")[0])
                self.link(self.id(current), self.id(found), "related_to", module, line, name)
        elif name == "mapped_column" or name == "Column":
            pass  # their ForeignKey("table.column") argument is visited on its own
        elif name in ("select", "insert", "update", "delete", "query", "get", "get_object_or_404", "get_list_or_404", "aget_object_or_404"):
            for item in node.args:
                item = item.value if isinstance(item, ast.Attribute) and not self.resolve(module, item) else item
                found = self.resolve(module, item) if isinstance(item, (ast.Name, ast.Attribute)) else None
                if isinstance(self.node(found), ast.ClassDef) and (name.endswith("_404") or self.is_table(found)):
                    self.link(scope, self.id(found), "queries", module, line)

    def request(self, module, node, name, scope):
        """`requests.get(f"{BASE}/orders/{id}")`: kept apart, and linked once the endpoints are known."""
        shift = name == "request"
        method = text(argument(node, 0, "method")) if shift else name
        url = argument(node, int(shift), "url")
        name = url.id if isinstance(url, ast.Name) else self.dotted(url) if isinstance(url, ast.Attribute) else None
        if name:  # the assignment just above the call, not the last in the file
            near = [v for v in module.values.get(name, ()) if v.lineno < node.lineno]
            url = max(near, key=lambda v: v.lineno) if near else url
        if is_call(url, "reverse", "reverse_lazy"):
            path = self.url_names.get(text(argument(url, 0, "viewname")) or "")
            url = ast.Constant("/" + path.lstrip("/")) if path is not None else None
        if not method or url is None or not isinstance(url, (ast.Constant, ast.JoinedStr, ast.BinOp, ast.Name, ast.Attribute)):
            return
        value = self.string(module, url)
        found = re.match(r"(https?://[^/?#]*|\{[^}]*\})?(/[^?#\s]*)", value)
        if found and re.search(r"/[\w-]", found[2]):
            self.calls.append({"source": scope, "kind": "http", "method": method.upper(), "path": found[2], "partial": (found[1] or "").startswith("{"),
                               "source_file": module.path, "source_location": f"L{node.lineno}"})

    def run(self):
        for step in (self.fastapi, self.dependencies, self.tables_of_routes, self.django, self.stored, self.code):
            step()
        return {"version": OUTPUT_VERSION, "nodes": list(self.nodes.values()), "links": list(self.links.values()), "calls": self.calls, "tasks": self.tasks}


CODE_FILE = re.compile(r"\.(py|pyi|ts|tsx|mts|cts|js|jsx|mjs|cjs|java|kt|kts|scala|go|rs|rb|php|cs|swift|dart|vue|svelte)$", re.IGNORECASE)
NAMED = re.compile(r"^\.?([A-Za-z_$][\w$]*)(?:\(\))?$")
MAX_CHECKED_FILES = 30_000


def placed(lines, line, name):
    """The name is on its line, or the line opens a bracket the name sits in: `export const {` then the names."""
    if line > len(lines):
        return False
    if name in lines[line - 1]:
        return True
    if not lines[line - 1].rstrip().endswith(("{", "(", "[")):
        return False
    return any(name in following for following in lines[line:line + 30])


def stale_files(root, graph):
    """Files whose code is not where the graph says: a name missing from the line it was read at.

    An update that stopped halfway can leave the graph as it was while its record says it is current; reading
    again only what changed since then would never mend it.
    """
    by_file = defaultdict(list)
    for node in graph.get("nodes", ()):
        path, at = node.get("source_file") or "", re.match(r"L(\d+)", str(node.get("source_location") or ""))
        named = NAMED.match(str(node.get("label") or ""))
        if path and at and named and CODE_FILE.search(path):
            by_file[path].append((int(at[1]), named[1]))
    stale = []
    for path in sorted(by_file)[:MAX_CHECKED_FILES]:
        full = os.path.join(root, path)
        try:
            if os.path.getsize(full) > MAX_FILE_BYTES:
                continue
            with open(full, encoding="utf-8", errors="replace") as file:
                lines = file.read().split("\n")
        except OSError:
            continue  # gone: the next read leaves it out
        found = by_file[path]
        wrong = sum(1 for line, name in found if not placed(lines, line, name))
        # One odd name is graphify's own way of naming; several, or all there is, is a file read long ago.
        if wrong >= 2 or (wrong and wrong == len(found)):
            stale.append(path)
    return stale


def main(root, graph_file, output, *flags):
    check = next((flag for flag in flags if flag in ("--check", "--settle")), None)
    tables = next((flag[len("--tables="):] for flag in flags if flag.startswith("--tables=")), None)
    with open(graph_file, encoding="utf-8") as file:
        graph = json.load(file)
    root = os.path.realpath(root)
    # Files that look stale in a graph just read whole are graphify's own way of naming, not old code.
    ignored = os.path.join(os.path.dirname(output), "stale-ignore.json")
    if check == "--check":
        try:
            with open(ignored, encoding="utf-8") as file:
                known = set(json.load(file))
        except (OSError, ValueError):
            known = set()
        stale = [path for path in stale_files(root, graph) if path not in known]
        if stale:
            print(f"stale: {len(stale)} files: {', '.join(stale[:5])}")
    elif check == "--settle":
        with open(f"{ignored}.{os.getpid()}", "w", encoding="utf-8") as file:
            json.dump(stale_files(root, graph), file)
        os.replace(f"{ignored}.{os.getpid()}", ignored)
    try:
        with open(tables, encoding="utf-8") as file:
            outside = json.load(file)
    except (OSError, ValueError, TypeError):
        outside = {}
    project = Project(root, graph, outside if isinstance(outside, dict) else {})
    result = project.run()
    part = f"{output}.{os.getpid()}"
    with open(part, "w", encoding="utf-8") as file:
        json.dump(result, file, ensure_ascii=False)
    os.replace(part, output)
    print(f"{len(result['nodes'])} endpoints, {len(result['links'])} links, {project.skipped} files not read")


if __name__ == "__main__":
    sys.setrecursionlimit(5000)
    main(*sys.argv[1:])
