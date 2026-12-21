"""Splits a project into the units people work on, and says what each one uses.

A server is split into domains, an app into screens, a web project into router pages (per workspace in a
monorepo). Reads a graphify graph.json, the backend.json beside it and a few source files as text; nothing
is imported or run. Usage: features.py <root> <graph.json> <backend.json> <output.json>
"""
import json
import os
import re
import sys
from collections import Counter, defaultdict

VERSION = 1
MAX_FILE_BYTES = 2_000_000
SCRIPT = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".vue", ".svelte")
MARKUP = (".tsx", ".jsx", ".vue", ".svelte", ".ts", ".js")
CODE = SCRIPT + (".py", ".swift", ".m", ".mm", ".h", ".kt", ".java", ".go", ".rb", ".php", ".rs", ".cs", ".dart")
VENDORED = re.compile(r"(^|/)(node_modules|Pods|Carthage|vendor|ThirdParty|thirdparty|[^/]+\.xcframework|\.yarn)/")
TEST = re.compile(r"(^|/)(tests?|__tests__|__test__|__mocks__|spec|androidTest|e2e|[^/]*UITests|[^/]*Tests)/|[._-](test|spec|stories)\.|(^|/)(test_|conftest)|Tests?\.(swift|kt|java)$")
USES = {"imports", "imports_from", "re_exports", "calls", "indirect_call", "references", "inherits", "implements", "uses", "enqueues", "queries", "related_to", "depends_on", "dispatches_to"}
IMPORTS = {"imports", "imports_from", "re_exports"}
# Folders that say what kind of code they hold, not what it is for.
LAYERS = {"view", "views", "viewcontroller", "viewcontrollers", "controller", "controllers", "scene", "scenes", "screen", "screens", "activity", "fragment", "ui", "model", "models", "viewmodel", "viewmodels", "view_model", "domain", "component", "components", "entry", "adapter", "util", "utils", "dialog", "compose", "contents", "reactor", "reactors", "cell", "cells", "container", "containers", "presenter", "presenters", "router", "coordinator"}
COMMON = {"common", "commonui", "base", "util", "utils", "di", "widget", "custom", "extension", "extensions", "shared", "core", "thirdparty", "designsystem", "design-system"}
CONTAINERS = ("Scenes", "Screens", "Features", "Presentation", "presentation", "Feature", "feature", "features")
# Parts of a page, next to it in the pages folder.
PARTS = {"components", "component", "hooks", "hook", "utils", "util", "apis", "api-hooks", "apihooks", "constants", "types", "schema", "schemas", "styles", "assets", "lib", "libs", "store", "stores", "context", "contexts", "mocks", "__tests__", "__test__", "tests", "test"}
GENERIC_ROUTE_FILES = {"router", "routers", "routes", "route", "views", "view", "api", "endpoints", "endpoint", "main", "__init__", "app", "handlers", "handler", "urls"}
MANY_PAGES = 12


def is_test(path):
    return bool(TEST.search(path))


def singular(name):
    return name[:-1] if len(name) > 3 and name.endswith("s") and not name.endswith("ss") else name


class Project:
    def __init__(self, root, graph, backend):
        self.root = root
        self.backend = backend or {}
        # backend.json also holds the tables models are stored in; only addresses make entries.
        self.addresses = [n for n in self.backend.get("nodes", []) if n.get("_origin", "backend") == "backend"]
        self.file_of, self.symbols, self.nodes = {}, Counter(), {}
        self.classes = defaultdict(list)
        for node in graph["nodes"]:
            file = str(node.get("source_file") or "")
            self.file_of[str(node["id"])] = file
            self.nodes[str(node["id"])] = node
            if not file or not file.endswith(CODE) or VENDORED.search(file):
                continue
            self.symbols[file] += 1
            label = str(node.get("label", ""))
            if label != file.rsplit("/", 1)[-1]:
                self.classes[file].append(node)
        self.files = sorted(self.symbols)
        self.imports, self.uses = defaultdict(set), defaultdict(Counter)
        barrels = defaultdict(set)
        links = graph.get("links", graph.get("edges", []))
        for link in links:
            relation = link.get("relation")
            if relation == "re_exports":
                a, b = self.ends(link)
                if a and b and a != b:
                    barrels[a].add(b)
        direct, via = defaultdict(set), defaultdict(set)
        for link in links:
            relation = link.get("relation")
            if relation not in USES:
                continue
            a, b = self.ends(link)
            # Product code does not use tests; graphify sometimes matches a name to one.
            if not a or not b or a == b or (is_test(b) and not is_test(a)):
                continue
            self.uses[a][b] += 1
            if relation in IMPORTS:
                (via if relation == "imports_from" and b in barrels else direct)[a].add(b)
        # `import {X} from './index'` is followed to X, not to everything index re-exports.
        for a, targets in direct.items():
            self.imports[a] |= targets
        for a, targets in via.items():
            self.imports[a] |= {b for b in targets if not barrels[b] & direct[a]}
        self.owner, self.units, self.areas, self.reached = {}, {}, [], defaultdict(set)

    def ends(self, link):
        a, b = self.file_of.get(str(link["source"])), self.file_of.get(str(link["target"]))
        return (a if a in self.symbols else None), (b if b in self.symbols else None)

    def read(self, path):
        full = os.path.realpath(os.path.join(self.root, path))
        if not full.startswith(self.root + os.sep):
            return ""
        try:
            if os.path.getsize(full) > MAX_FILE_BYTES:
                return ""
            with open(full, encoding="utf-8", errors="replace") as file:
                return file.read()
        except OSError:
            return ""

    def package(self, folder):
        try:
            found = json.loads(self.read(os.path.join(folder, "package.json") if folder else "package.json") or "{}")
        except ValueError:
            return {}
        return found if isinstance(found, dict) else {}

    def area(self, name, kind, folder):
        area = {"id": f"a{len(self.areas)}", "name": name, "kind": kind, "folder": folder}
        self.areas.append(area)
        return area

    def unit(self, area, key, name, kind, group=""):
        id = f"{area['id']}/{key}"
        if id not in self.units:
            self.units[id] = {"id": id, "area": area["id"], "name": name, "kind": kind, "group": group, "files": [], "entries": []}
        return self.units[id]

    def own(self, file, unit):
        if file not in self.owner:
            self.owner[file] = unit["id"]
            unit["files"].append(file)

    def left(self, folder=""):
        """Files below a folder that no unit has taken yet."""
        start = folder + "/" if folder else ""
        return [f for f in self.files if f not in self.owner and f.startswith(start)]

    def entry(self, unit, node, type, **more):
        unit["entries"].append({"id": str(node["id"]), "label": str(node.get("label", "")).removesuffix("()"), "type": type,
                                "file": str(node.get("source_file") or ""), "line": str(node.get("source_location") or ""), **more})

    def share(self, area, folder, depth, skip=()):
        """What is left becomes shared code, one unit per folder."""
        start = len(folder.split("/")) if folder else 0
        for file in self.left(folder):
            parts = file.split("/")
            at = start + 1 if len(parts) > start + 2 and parts[start] in skip else start
            key = "/".join(parts[:min(at + depth, len(parts) - 1)]) or "(root)"
            self.own(file, self.unit(area, "shared:" + key, key[len(folder) + 1:] if folder and key.startswith(folder + "/") else key, "shared"))

    def reach(self, starts, blocked):
        """Files used from these, through imports. Stops at what another unit owns."""
        seen, queue = set(starts), list(starts)
        while queue:
            for next in self.imports.get(queue.pop(), ()):
                if next not in seen and not blocked(next):
                    seen.add(next)
                    queue.append(next)
        return seen

    def claim(self, area, folder, starts, common=()):
        """Code only one unit uses is that unit's own; `starts` maps a unit id to its first files.
        What is in a folder called one of `common` stays shared even while a single unit uses it."""
        inside = folder + "/" if folder else ""
        reached = defaultdict(set)
        for id, files in starts.items():
            for file in self.reach(files, lambda f: not f.startswith(inside) or self.owner.get(f, id) != id):
                reached[file].add(id)
                self.reached[id].add(file)
        for file, users in sorted(reached.items()):
            if len(users) == 1 and not set(file[len(inside):].split("/")[:-1]) & set(common):
                self.own(file, self.units[next(iter(users))])

    # Servers
    def django(self, folder):
        prefix = folder + "/" if folder else ""
        area = self.area(os.path.basename(folder or self.root), "django", folder)
        marks = re.compile(r"(^|/)(apps|models|views|urls|serializers|tasks|admin)(\.py|/)")
        config = {os.path.dirname(f) for f in self.files if f.startswith(prefix) and os.path.basename(f) in ("wsgi.py", "asgi.py", "settings.py")}
        domains = set()
        for file in self.files:
            if not file.startswith(prefix) or not file.endswith(".py") or is_test(file):
                continue
            parts = file[len(prefix):].split("/")
            for i in range(1, len(parts)):
                # `apps/` itself is where the domains are, not a domain.
                if marks.search("/" + "/".join(parts[i:i + 1]) + ("" if i == len(parts) - 1 else "/")) and not (parts[i] == "apps" and i < len(parts) - 1):
                    # `category/internal/views` is the inside of `category`.
                    while i > 1 and parts[i - 1] in ("internal", "external"):
                        i -= 1
                    domains.add(prefix + "/".join(parts[:i]))
                    break
        domains = {d for d in domains if d not in config and os.path.basename(d) not in ("apps", "src")}
        # A folder that only includes the others' urls.py is where the domains are.
        def holds(folder):
            own = {f[len(folder) + 1:].split("/")[0] for f in self.files if f.startswith(folder + "/") and not is_test(f)}
            return not own & {"apps.py", "models.py", "models", "views.py", "views", "admin.py", "serializers.py"} and sum(bool(marked(folder + "/" + o)) for o in own if o not in ("internal", "external")) > 1
        def marked(folder):
            return any(f.startswith(folder + "/") and re.match(r"(apps|models|views|serializers|tasks|admin)(\.py|/)", f[len(folder) + 1:]) for f in self.files)
        for domain in [d for d in domains if holds(d)]:
            domains.remove(domain)
            domains |= {os.path.dirname(f) for f in self.files if f.startswith(domain + "/") and os.path.basename(f) == "apps.py"}
            domains |= {domain + "/" + name for name in {f[len(domain) + 1:].split("/")[0] for f in self.files if f.startswith(domain + "/")} if marked(domain + "/" + name)}
        domains = {d for d in domains if not any(d.startswith(o + "/") for o in domains)}
        for domain in sorted(domains):
            unit = self.unit(area, domain, os.path.basename(domain), "domain")
            for file in self.left(domain):
                self.own(file, unit)
        self.share(area, folder, 2, {"src"})
        self.endpoints({u["id"] for u in self.units.values() if u["area"] == area["id"]}, area)
        return area

    def endpoints(self, mine, area):
        handlers = {}
        for link in self.backend.get("links", []):
            if link.get("relation") == "routes_to":
                handlers.setdefault(link["source"], link["target"])
        for node in self.addresses:
            file = self.file_of.get(handlers.get(node["id"]), "") or node.get("source_file")
            unit = self.units.get(self.owner.get(file))
            if unit and unit["id"] in mine:
                self.entry(unit, node, "endpoint", part=self.part(unit, file), handler=handlers.get(node["id"]))
                if unit["kind"] == "shared" and area["kind"] == "django":
                    unit["kind"] = "domain"
        for unit in self.units.values():
            if unit["id"] in mine:
                if not unit["entries"] and unit["name"].lower() in COMMON:
                    unit["kind"] = "shared"
                unit["entries"] = self.once(unit["entries"])

    @staticmethod
    def once(entries):
        """Django can mount the same views under two prefixes: `/v14/orders` and `/orders` are one endpoint."""
        kept = {}
        for entry in sorted(entries, key=lambda e: -len(e["label"])):
            method, _, path = entry["label"].partition(" ")
            same = next((k for k in kept.get((method, entry["handler"]), ()) if k["label"].endswith(path) and path.startswith("/")), None)
            if same:
                same["also"] = same.get("also", []) + [path]
            else:
                kept.setdefault((method, entry["handler"]), []).append(entry)
        return sorted((e for group in kept.values() for e in group), key=lambda e: (("public", "external", "internal").index(e.get("part", "public")), e["label"].partition(" ")[::-1]))

    @staticmethod
    def part(unit, file):
        """Who a Django endpoint is for, when the domain keeps them apart in folders."""
        inner = file[len(unit["id"].split("/", 1)[1]):].split("/")
        return "internal" if "internal" in inner else "external" if "external" in inner else "public"

    def fastapi(self, folder):
        area = self.area(os.path.basename(folder or self.root), "fastapi", folder)
        prefix = folder + "/" if folder else ""
        starts, handlers = defaultdict(list), {}
        for link in self.backend.get("links", []):
            if link.get("relation") == "routes_to":
                handlers.setdefault(link["source"], link["target"])
        for node in self.addresses:
            file = self.file_of.get(handlers.get(node["id"]), "") or str(node.get("source_file") or "")
            if not file.startswith(prefix) or file not in self.symbols or file in self.owner:
                continue
            stem, parent = os.path.basename(file).removesuffix(".py"), os.path.basename(os.path.dirname(file))
            name = parent if stem in GENERIC_ROUTE_FILES and parent and parent not in GENERIC_ROUTE_FILES and file.count("/") > prefix.count("/") else stem
            unit = self.unit(area, name, name, "domain")
            if file not in starts[unit["id"]]:
                starts[unit["id"]].append(file)
        names = {singular(self.units[id]["name"]): id for id in starts}
        for id, files in starts.items():
            for file in files:
                self.own(file, self.units[id])
                # `orders/router.py`: the package is the domain.
                package = os.path.dirname(file)
                if os.path.basename(package) == self.units[id]["name"]:
                    for other in self.left(package):
                        self.own(other, self.units[id])
        for file in self.left(folder):
            parts = file[len(prefix):].split("/")
            id = names.get(singular(parts[-1].removesuffix(".py"))) if file.endswith(".py") and not is_test(file) else None
            if id:
                self.own(file, self.units[id])
        self.claim(area, folder, starts)
        self.share(area, folder, 2)
        self.endpoints({u["id"] for u in self.units.values() if u["area"] == area["id"]}, area)
        return area

    # Apps
    def screens(self, kind, extensions, named, base=""):
        """iOS and Android: a screen is the folder that holds its view controller, activity or fragment."""
        found = {}
        for file in self.files:
            if file.endswith(extensions) and not is_test(file):
                nodes = [n for n in self.classes[file] if named.search(str(n.get("label", ""))) and (n.get("_callable_class") or kind == "android" and n.get("_callable"))]
                # An extension file repeats the class; the file that has its name defines it.
                nodes = [n for n in nodes if len(nodes) == 1 or not re.match(r"(Base|Abstract)", n["label"])]
                if nodes:
                    found[file] = nodes
        if not found:
            return
        area = self.area(os.path.basename(self.root), kind, base)
        host = re.compile(r'moduleName:\s*"([A-Z]\w+)"|getMainComponentName\(\)[^"\n]*"([A-Z]\w+)"|ARG_COMPONENT_NAME,\s*"([A-Z]\w+)"|(?:MODULE_NAME|COMPONENT_NAME)\s*(?::\s*String\s*)?=\s*"([A-Z]\w+)"')
        container = self.container(found)
        direct = {os.path.dirname(f) for f in self.files if f.endswith(extensions)}
        layered = {os.path.dirname(d) for f in self.files if f.endswith(extensions) for d in self.parents(os.path.dirname(f)) if os.path.basename(d).lower() in LAYERS}
        # `Main/` with a tab bar of its own beside Home, Benefit and Mypage holds screens; it is not one.
        inside = defaultdict(set)
        for file in found:
            own = next((d for d in self.parents(os.path.dirname(file)) if os.path.basename(d).lower() not in LAYERS), "")
            inside[os.path.dirname(own)].add(own)
        hubs = {folder for folder, screens in inside.items() if len(screens) > 2}
        hosts = {}
        for file in found:
            names = [next(filter(None, m)) for m in host.findall(self.read(file))]
            if names:
                hosts[file] = names[0]
        # A folder of React Native hosts is many screens, not one.
        rn = {d for d in {os.path.dirname(f) for f in hosts} if sum(os.path.dirname(f) == d for f in hosts) * 2 > sum(os.path.dirname(f) == d for f in found) and re.search(r"(^|/)(rn|reactnative)(/|$)", d, re.I)}
        for file, nodes in found.items():
            if os.path.dirname(file) in rn:
                name = hosts.get(file) or nodes[0]["label"]
                self.own(file, self.unit(area, "rn:" + name, re.sub(r"Screen$", "", name), "screen", "React Native"))
        for file in self.left():
            if not file.endswith(extensions) or not file.startswith(container + "/"):
                continue
            folder, group = self.screen_folder(container, os.path.dirname(file), direct, layered, hubs)
            if folder:
                common = any(p.lower() in COMMON for p in folder[len(container) + 1:].split("/"))
                self.own(file, self.unit(area, folder, os.path.basename(folder), "shared" if common else "screen", group))
        for file, nodes in found.items():
            unit = self.units.get(self.owner.get(file))
            if unit and unit["area"] == area["id"]:
                for node in nodes:
                    self.entry(unit, node, "screen", **({"opens": hosts[file]} if file in hosts else {}))
        for unit in self.units.values():
            if unit["area"] == area["id"] and not unit["entries"]:
                unit.update(kind="shared", group="")
        for file in self.left():
            if file.endswith(extensions):
                parts = file.split("/")
                module = "/".join(parts[:parts.index("src")]) if "src" in parts[1:] else "/".join(parts[:min(2, len(parts) - 1)]) or "(root)"
                self.own(file, self.unit(area, "shared:" + module, module, "shared"))

    @staticmethod
    def parents(folder):
        while folder:
            yield folder
            folder = os.path.dirname(folder)

    def container(self, found):
        """The folder all screens are in: one that says so by name, or else what their paths have in common."""
        totals = Counter()
        for file in found:
            parts = file.split("/")[:-1]
            at = next((i for i, part in enumerate(parts) if part in CONTAINERS and i >= (parts.index("src") if "src" in parts else 0)), None)
            if at is not None:
                totals["/".join(parts[:at + 1])] += 1
        if totals and totals.most_common(1)[0][1] * 2 > len(found) * 0.8:
            return totals.most_common(1)[0][0]
        folders = [os.path.dirname(f) for f in found]
        return os.path.commonpath(folders) if len(set(folders)) > 1 else os.path.dirname(folders[0])

    @staticmethod
    def screen_folder(container, folder, direct, layered, hubs):
        parts = folder[len(container) + 1:].split("/") if folder != container else []
        start = max((i + 1 for i, part in enumerate(parts[:-1]) if part == "Tabs"), default=0)
        best = None
        for i in range(start, len(parts)):
            if parts[i].lower() in LAYERS or parts[i] == "Tabs":
                continue
            best = i
            here = "/".join([container, *parts[:i + 1]])
            if (here in direct or here in layered) and here not in hubs:
                break
        if best is None:
            return None, ""
        group = [p for p in parts[:best] if p.lower() not in LAYERS and p != "Tabs"]
        return "/".join([container, *parts[:best + 1]]), "/".join(group)

    def react_native(self, folder):
        prefix = folder + "/" if folder else ""
        base = next((b for b in (prefix + "src/screens", prefix + "screens", prefix + "app/screens", prefix + "src/pages") if self.left(b)), None)
        if not base:
            return False
        area = self.area(os.path.basename(folder or self.root), "rn", folder)
        registry = set()
        for file in self.left(folder):
            if "AppRegistry" in (body := self.read(file)) and not is_test(file):
                registry |= set(re.findall(r"\bname:\s*['\"](\w+)['\"]", body)) | set(re.findall(r"registerComponent\(\s*['\"](\w+)['\"]", body))
        for file in self.left(base):
            parts = file[len(base) + 1:].split("/")
            name = parts[0] if len(parts) > 1 else re.sub(r"\.\w+$", "", parts[0])
            if name != "index":
                self.own(file, self.unit(area, f"{base}/{name}", re.sub(r"Screen$", "", name) or name, "screen"))
        for unit in [u for u in self.units.values() if u["area"] == area["id"]]:
            name = unit["id"].rsplit("/", 1)[1]
            file = min((f for f in unit["files"] if re.search(rf"(^|/)({re.escape(name)}|index)\.\w+$", f)), key=lambda f: (f.count("/"), f), default=None)
            if file:
                node = next((n for n in self.classes[file] if str(n["label"]).removesuffix("()") == name), None) or self.file_node(file)
                self.entry(unit, node, "screen", **({"opens": name} if name in registry else {}))
        starts = {u["id"]: list(u["files"]) for u in self.units.values() if u["area"] == area["id"]}
        self.claim(area, folder, {id: [f for f in files if not is_test(f)] for id, files in starts.items()}, ("shared", "common"))
        self.share(area, folder, 2, {"src"})
        return True

    def file_node(self, file):
        name = file.rsplit("/", 1)[-1]
        for id, node in self.by_file().get(file, {}).items():
            if str(node.get("source_location")) == "L1" and str(node.get("label", "")).endswith(name):
                return node
        return next(iter(self.by_file().get(file, {}).values()), {"id": "", "label": name, "source_file": file})

    def by_file(self):
        if not hasattr(self, "_by_file"):
            self._by_file = defaultdict(dict)
            for id, node in self.nodes.items():
                if self.file_of[id] in self.symbols:
                    self._by_file[self.file_of[id]][id] = node
        return self._by_file

    # Web
    def pages(self, folder, next_app):
        """(file, route) of each router page."""
        prefix, found = folder + "/" if folder else "", []
        mine = [f for f in self.left(folder) if f.endswith(MARKUP) and not is_test(f)]
        for base in ("src/app/", "app/"):
            for file in mine:
                if file.startswith(prefix + base) and re.search(r"(^|/)page\.\w+$", file):
                    parts = file[len(prefix + base):].split("/")[:-1]
                    found.append((file, "/" + "/".join(p for p in parts if not re.match(r"[(@]", p))))
        if next_app:
            for base in ("src/pages/", "pages/"):
                for file in mine:
                    if file.startswith(prefix + base):
                        route = re.sub(r"\.\w+$", "", file[len(prefix + base):])
                        if not re.match(r"(_|api/|(404|500)$)", route) and "/_" not in route:
                            found.append((file, "/" + re.sub(r"(^|/)index$", "", route)))
        if found:
            return found
        for base in ("src/pages/", "pages/", "src/routes/", "app/routes/", "src/views/", "src/screens/"):
            files = [f for f in mine if f.startswith(prefix + base) and f.endswith(MARKUP[:4])]
            if not files:
                continue
            here = defaultdict(list)
            for file in files:
                parts = file[len(prefix + base):].split("/")
                if not any(p.lower() in PARTS or p.startswith("-") for p in parts[:-1]) and not re.match(r"(_|route-tree|routes?\.|routeTree)", parts[-1]):
                    here["/".join(parts[:-1])].append(file)
            for at, group in here.items():
                # `OrderListPage.tsx` next to its helpers: only that one is the page.
                main = [f for f in group if re.search(r"(Page|Screen|View|/page)\.\w+$" if "routes" in base else r"(Page|Screen|View|/index|/page)\.\w+$", f)] or group
                for file in main:
                    stem = re.sub(r"\.\w+$", "", file.rsplit("/", 1)[-1])
                    route = "/" + at if at and (stem == "index" or len(main) == 1 and re.search(r"(Page|Screen|View|page)$", stem)) else "/" + "/".join(filter(None, [at, stem]))
                    if "routes" in base:  # TanStack and React Router: `_layout` is not in the address
                        route = "/" + "/".join(p for p in route.split("/") if p and not p.startswith("_"))
                    found.append((file, re.sub(r"/index$", "", route) or "/"))
            if found:
                return found
        return []

    def web(self, folder, name, package):
        needs = {**(package.get("dependencies") or {}), **(package.get("devDependencies") or {})}
        area = self.area(name, "web", folder)
        pages = self.pages(folder, "next" in needs)
        # `/[locale]/products/[id]` belongs with the other `products` pages.
        first = {route: next((p for p in route.split("/") if p and p[0] not in "[:$"), "") for _, route in pages}
        alike = Counter(first.values())
        starts = {}
        for file, route in pages:
            group = "/" + first[route] if len(pages) > MANY_PAGES and first[route] and alike[first[route]] > 1 else ""
            unit = self.unit(area, route, route, "page", group)
            self.own(file, unit)
            starts.setdefault(unit["id"], []).append(file)
            name_of = [n for n in self.classes[file] if n.get("_callable") or str(n.get("label", "")).endswith("()")]
            node = next((n for n in name_of if re.search(r"(Page|Screen|View)(\(\))?$", str(n["label"]))), None) or self.file_node(file)
            self.entry(unit, node, "page", route=route)
        if not pages:
            unit = self.unit(area, "app", name, "app")
            for file in self.left(folder):
                self.own(file, unit)
            return area
        # A page in a feature folder keeps what sits beside it.
        for id, files in starts.items():
            for file in files:
                beside = os.path.dirname(file)
                if sum(os.path.dirname(f) == beside for f, _ in pages) == 1:
                    for other in self.left(beside):
                        if any(p.lower() in PARTS for p in other[len(beside) + 1:].split("/")[:-1]):
                            self.own(other, self.units[id])
        self.claim(area, folder, starts)
        self.share(area, folder, 1, {"src"})
        return area

    def packages(self):
        """Folders with a package.json, outermost first."""
        folders = {""}
        for file in self.files:
            folders.update(self.parents(os.path.dirname(file)))
        return sorted((f for f in folders if not VENDORED.search(f + "/") and os.path.isfile(os.path.join(self.root, f, "package.json"))), key=lambda f: (f.count("/") if f else -1, f))

    def split(self):
        for file in [f for f in self.files if os.path.basename(f) == "manage.py"]:
            if "django" in self.read(file).lower():
                self.django(os.path.dirname(file))
        if self.addresses:
            handled = {str(n.get("source_file") or "") for n in self.addresses}
            rest = [f for f in handled if f in self.symbols and f not in self.owner and not is_test(f)]
            if rest:
                top = os.path.commonpath([os.path.dirname(f) for f in rest]) if rest else ""
                package = next((p for p in self.parents(top) if os.path.isfile(os.path.join(self.root, p, "pyproject.toml")) or os.path.isfile(os.path.join(self.root, p, "requirements.txt"))), "")
                self.fastapi(package)
        packages = self.packages()
        root = self.package("")
        # The native shell around a React Native app has no screens of its own.
        if not ("react-native" in (root.get("dependencies") or {}) and self.react_native("")):
            self.screens("ios", (".swift",), re.compile(r"(ViewController|Screen)$"))
            self.screens("android", (".kt", ".java"), re.compile(r"(Activity|Fragment)$"))
        monorepo = bool(root.get("workspaces")) or os.path.isfile(os.path.join(self.root, "pnpm-workspace.yaml"))
        libraries = None
        for folder in sorted(packages, key=lambda f: -f.count("/") if f else 1):
            package = self.package(folder)
            needs = {**(package.get("dependencies") or {}), **(package.get("devDependencies") or {}), **(package.get("peerDependencies") or {})}
            if not any(f.endswith(SCRIPT) for f in self.left(folder)):
                continue
            native = "react-native" in needs and not needs.keys() & {"next", "react-dom"}
            if not folder and (monorepo and len(packages) > 1 or native):
                continue
            if native and self.react_native(folder):
                continue
            inner = os.path.basename(folder) if folder else os.path.basename(self.root)
            # Something others import is a part, even when it can be run on its own to look at it.
            imported = any(package.get(key) for key in ("main", "module", "exports"))
            page = os.path.isfile(os.path.join(self.root, folder, "index.html")) or "react-scripts" in needs
            application = not folder or folder.split("/")[0] in ("apps", "services", "sites") or not imported and ("next" in (package.get("dependencies") or {}) or page)
            if not native and application and (needs.keys() & {"next", "react", "vue", "svelte", "@angular/core", "react-dom", "solid-js"} or self.pages(folder, "next" in needs)):
                self.web(folder, inner, package)
            elif folder:
                if libraries is None:
                    libraries = self.area("공용 패키지", "library", "")
                unit = self.unit(libraries, "shared:" + folder, folder, "shared")
                for file in self.left(folder):
                    self.own(file, unit)
        if self.left():
            self.share(self.area(os.path.basename(self.root) if not self.areas else "그 밖의 코드", "other", ""), "", 2)

    def result(self):
        links, number = defaultdict(int), {f: i for i, f in enumerate(self.files)}
        for a, targets in self.uses.items():
            if is_test(a):
                continue
            for b, times in targets.items():
                x, y = self.owner.get(a), self.owner.get(b)
                if x and y and x != y:
                    links[x, y] += times
        units, sharers = [], Counter(f for files in self.reached.values() for f in files)
        for unit in self.units.values():
            tests = [f for f in unit["files"] if is_test(f)]
            files = [f for f in unit["files"] if not is_test(f)]
            if not files:
                continue
            unit["files"] = sorted(number[f] for f in files)
            unit["tests"] = sorted(number[f] for f in tests)
            # Code it uses inside its own project that others use too, with how many do.
            unit["also"] = sorted([number[f], sharers[f]] for f in self.reached.get(unit["id"], ()) if self.owner.get(f) != unit["id"] and not is_test(f))
            units.append(unit)
        kept = {u["id"] for u in units}
        used = {u["area"] for u in units}
        return {"version": VERSION, "areas": [a for a in self.areas if a["id"] in used], "units": units, "links": [[a, b, n] for (a, b), n in sorted(links.items()) if a in kept and b in kept],
                "files": [[f, self.symbols[f]] for f in self.files]}


def load(path):
    try:
        with open(path, encoding="utf-8") as file:
            return json.load(file)
    except (OSError, ValueError):
        return None


def main(root, graph_file, backend_file, output):
    project = Project(os.path.realpath(root), load(graph_file), load(backend_file))
    project.split()
    result = project.result()
    part = f"{output}.{os.getpid()}"
    with open(part, "w", encoding="utf-8") as file:
        json.dump(result, file, ensure_ascii=False, separators=(",", ":"))
    os.replace(part, output)
    kinds = Counter(u["kind"] for u in result["units"])
    print(", ".join(f"{n} {kind}" for kind, n in kinds.most_common()) or "no units")


if __name__ == "__main__":
    main(*sys.argv[1:5])
