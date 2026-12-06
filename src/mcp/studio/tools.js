"use strict";
/**
 * Catalogue d'outils du MCP BloxForge Studio.
 *
 * Chaque outil est soit :
 *   - du code Luau (`code`) exécuté DANS le plugin Studio : il lit ses arguments dans la
 *     variable globale ARGS et utilise les aides BF.* fournies par le plugin
 *     (BF.resolve, BF.ser, BF.setProps, BF.tree, BF.record, BF.selection, BF.c…).
 *   - un `run(ctx, args)` côté node, pour les outils qui n'ont pas besoin de Studio.
 *
 * Le Luau s'exécute au niveau plugin : accès complet au DataModel, à Selection,
 * ChangeHistoryService, LogService, PluginGuiService, et à l'objet `plugin` lui-même.
 */

const fx = require("./fx");
const { diffLines } = require("./diff");
const official = require("./official");

const str = (description) => ({ type: "string", description });
const num = (description) => ({ type: "number", description });
const bool = (description) => ({ type: "boolean", description });
const arr = (description, items) => ({ type: "array", description, items });
const obj = (description) => ({ type: "object", description, additionalProperties: true });

/** Schéma commun : quel Studio viser quand plusieurs sont ouverts. */
const STUDIO = str("Identifiant, nom ou placeId d'un Studio quand plusieurs sont ouverts (voir studio_status).");

/* ------------------------------------------------------------------ *
 * Données de la scène
 * ------------------------------------------------------------------ */

const TREE = `
local root = BF.resolve(ARGS.path or "game")
local node = BF.tree(root, { depth = ARGS.depth, kids = ARGS.kids })
return node
`;

const FIND = `
local root = ARGS.root and BF.resolve(ARGS.root) or game
local q = ARGS.query or {}
local limit = math.max(1, math.min(tonumber(ARGS.limit) or 40, 500))
local out = {}
for _, inst in ipairs(root:GetDescendants()) do
  local keep = true
  if q.class and not inst:IsA(q.class) then keep = false end
  if keep and q.name and not string.find(inst.Name:lower(), q.name:lower(), 1, true) then keep = false end
  if keep and q.path and not string.find(inst:GetFullName():lower(), q.path:lower(), 1, true) then keep = false end
  if keep and q.tag and not BF.c:HasTag(inst, q.tag) then keep = false end
  if keep and q.attribute then
    local attrs = BF.attrs(inst)
    if attrs[q.attribute] == nil then keep = false
    elseif q.value ~= nil and tostring(attrs[q.attribute]) ~= tostring(q.value) then keep = false end
  end
  if keep then
    out[#out + 1] = { path = inst:GetFullName(), class = inst.ClassName }
    if #out >= limit then break end
  end
end
return { count = #out, results = out }
`;

const INSPECT = `
local inst = BF.resolve(ARGS.path)
local children = {}
local kids = inst:GetChildren()
for _, ch in ipairs(kids) do
  if #children >= 200 then break end
  children[#children + 1] = { name = ch.Name, class = ch.ClassName }
end
local info = {
  path = inst:GetFullName(),
  class = inst.ClassName,
  attributes = BF.attrs(inst),
  tags = BF.c:GetTags(inst),
  properties = BF.props(inst, ARGS.properties),
  children = children,
  childCount = #kids,
}
if inst:IsA("LuaSourceContainer") then info.sourceLength = #inst.Source end
return info
`;

const GET_PROPS = `
local inst = BF.resolve(ARGS.path)
return { path = inst:GetFullName(), class = inst.ClassName, properties = BF.props(inst, ARGS.names) }
`;

const SET_PROPS = `
local inst = BF.resolve(ARGS.path)
local result = BF.setProps(inst, ARGS.properties or {})
return { path = inst:GetFullName(), modified = result.set, errors = result.errors }
`;

const CREATE = `
local parent = ARGS.parent and BF.resolve(ARGS.parent) or workspace
local ok, inst = pcall(Instance.new, ARGS.class)
if not ok or not inst then error("Classe inconnue : " .. tostring(ARGS.class)) end
BF.record("BloxForge · création " .. tostring(ARGS.class), function()
  if ARGS.name then inst.Name = ARGS.name end
  if ARGS.properties then BF.setProps(inst, ARGS.properties) end
  inst.Parent = parent
end)
return { path = inst:GetFullName(), class = inst.ClassName }
`;

const DELETE = `
local inst = BF.resolve(ARGS.path)
local full = inst:GetFullName()
BF.record("BloxForge · suppression", function()
  inst:Destroy()
end)
return { deleted = full }
`;

const CLONE = `
local src = BF.resolve(ARGS.path)
local parent = ARGS.parent and BF.resolve(ARGS.parent) or src.Parent
if not parent then error("L'instance n'a pas de parent : indique un parent.") end
local copy
BF.record("BloxForge · clone", function()
  copy = src:Clone()
  if ARGS.name then copy.Name = ARGS.name end
  copy.Parent = parent
end)
return { path = copy:GetFullName(), class = copy.ClassName }
`;

const MOVE = `
local parent = BF.resolve(ARGS.parent)
local moved = {}
BF.record("BloxForge · déplacement", function()
  for _, p in ipairs(ARGS.paths or {}) do
    local inst = BF.resolve(p)
    inst.Parent = parent
    moved[#moved + 1] = inst:GetFullName()
  end
end)
return { parent = parent:GetFullName(), moved = moved }
`;

const SET_ATTRS = `
local inst = BF.resolve(ARGS.path)
local done, errors = {}, {}
for key, value in pairs(ARGS.attributes or {}) do
  local ok, err = pcall(function()
    inst:SetAttribute(key, BF.decode(value))
  end)
  if ok then done[#done + 1] = key else errors[#errors + 1] = key .. " : " .. tostring(err) end
end
return { path = inst:GetFullName(), set = done, errors = errors, attributes = BF.attrs(inst) }
`;

const SET_TAGS = `
local inst = BF.resolve(ARGS.path)
for _, tag in ipairs(ARGS.add or {}) do pcall(function() BF.c:AddTag(inst, tag) end) end
for _, tag in ipairs(ARGS.remove or {}) do pcall(function() BF.c:RemoveTag(inst, tag) end) end
return { path = inst:GetFullName(), tags = BF.c:GetTags(inst) }
`;

const GET_SELECTION = `
local out = {}
for _, inst in ipairs(BF.selection:Get()) do
  out[#out + 1] = { path = inst:GetFullName(), class = inst.ClassName }
end
return { count = #out, selection = out }
`;

const SET_SELECTION = `
local list = {}
local missing = {}
for _, p in ipairs(ARGS.paths or {}) do
  local ok, inst = pcall(BF.resolve, p)
  if ok and inst then list[#list + 1] = inst else missing[#missing + 1] = p end
end
BF.selection:Set(list)
local names = {}
for _, inst in ipairs(list) do names[#names + 1] = inst:GetFullName() end
return { count = #list, selected = names, missing = missing }
`;

/* ------------------------------------------------------------------ *
 * Scripts
 * ------------------------------------------------------------------ */

const LIST_SCRIPTS = `
local root = ARGS.path and BF.resolve(ARGS.path) or game
local out = {}
for _, inst in ipairs(root:GetDescendants()) do
  if inst:IsA("LuaSourceContainer") then
    local lines = select(2, inst.Source:gsub("\\n", "\\n")) + 1
    out[#out + 1] = { path = inst:GetFullName(), class = inst.ClassName, lines = lines }
  end
end
table.sort(out, function(a, b) return a.path < b.path end)
return { count = #out, scripts = out }
`;

const READ_SCRIPT = `
local inst = BF.resolve(ARGS.path)
if not inst:IsA("LuaSourceContainer") then
  error(inst:GetFullName() .. " n'est pas un script (classe " .. inst.ClassName .. ")")
end
local source = inst.Source
local total = select(2, source:gsub("\\n", "\\n")) + 1
local startLine = math.max(1, math.floor(tonumber(ARGS.start_line) or 1))
local maxLines = math.max(1, math.min(tonumber(ARGS.max_lines) or 2000, 5000))
local lines = {}
local index = 0
for line in (source .. "\\n"):gmatch("(.-)\\n") do
  index += 1
  if index >= startLine then
    lines[#lines + 1] = line
    if #lines >= maxLines then break end
  end
end
return {
  path = inst:GetFullName(),
  class = inst.ClassName,
  totalLines = total,
  startLine = startLine,
  source = table.concat(lines, "\\n"),
}
`;

const WRITE_SCRIPT = `
local inst
local created = false
if ARGS.create_class then
  local parentPath, name = string.match(ARGS.path, "^(.*)%.([^%.]+)$")
  if not parentPath then error("Chemin invalide : " .. tostring(ARGS.path)) end
  local parent = BF.resolve(parentPath)
  inst = parent:FindFirstChild(name, true)
  if not inst then
    inst = Instance.new(ARGS.create_class)
    inst.Name = name
    inst.Parent = parent
    created = true
  end
else
  inst = BF.resolve(ARGS.path)
end
if not inst:IsA("LuaSourceContainer") then
  error(inst:GetFullName() .. " n'est pas un script (classe " .. inst.ClassName .. ")")
end
local source = tostring(ARGS.source or "")
BF.record("BloxForge · écriture " .. inst.Name, function()
  inst.Source = source
end)
return {
  path = inst:GetFullName(),
  created = created,
  lines = select(2, source:gsub("\\n", "\\n")) + 1,
  note = "Les scripts synchronisés par Rojo (dossiers .TS) sont écrasés au prochain rbxtsc.",
}
`;

const GREP = `
local root = ARGS.path and BF.resolve(ARGS.path) or game
local needle = tostring(ARGS.pattern or "")
if needle == "" then error("pattern vide") end
local regex = ARGS.regex == true
local limit = math.max(1, math.min(tonumber(ARGS.limit) or 40, 300))
local out = {}
local scanned = 0
for _, inst in ipairs(root:GetDescendants()) do
  if inst:IsA("LuaSourceContainer") then
    scanned += 1
    local lineNo = 0
    for line in (inst.Source .. "\\n"):gmatch("(.-)\\n") do
      lineNo += 1
      local hit
      if regex then
        local ok, found = pcall(string.find, line, needle)
        hit = ok and found ~= nil
      else
        hit = string.find(line:lower(), needle:lower(), 1, true) ~= nil
      end
      if hit then
        out[#out + 1] = { path = inst:GetFullName(), line = lineNo, text = (string.gsub(line, "^%s+", "")) }
        if #out >= limit then break end
      end
    end
    if #out >= limit then break end
  end
end
return { count = #out, scanned = scanned, matches = out }
`;

/* ------------------------------------------------------------------ *
 * Caméra, historique, test
 * ------------------------------------------------------------------ */

const GET_CAMERA = `
local cam = workspace.CurrentCamera
if not cam then return { camera = nil, note = "Aucune caméra en mode édition." } end
return {
  position = tostring(cam.CFrame.Position),
  cframe = tostring(cam.CFrame),
  focus = tostring(cam.Focus),
  fieldOfView = cam.FieldOfView,
  cameraType = tostring(cam.CameraType),
}
`;

const FOCUS_CAMERA = `
local cam = workspace.CurrentCamera
if not cam then error("Aucune caméra en mode édition.") end
local subject
if ARGS.path then subject = BF.resolve(ARGS.path) end
if not subject and ARGS.position then
  local ok, pos = pcall(function() return loadstring("return " .. tostring(ARGS.position))() end)
  if not ok or not pos then error("position invalide : " .. tostring(ARGS.position)) end
  cam.CFrame = CFrame.lookAt(pos, Vector3.new(0, 0, 0))
  return { position = tostring(cam.CFrame.Position) }
end
if not subject then error("Indique path ou position.") end
local center, size
if subject:IsA("BasePart") then
  center, size = subject.Position, subject.Size
else
  local ok, cf, boxSize = pcall(function() return subject:GetBoundingBox() end)
  if ok and cf then center, size = cf.Position, boxSize else center, size = Vector3.new(0, 0, 0), Vector3.new(10, 10, 10) end
end
local distance = math.max(tonumber(ARGS.distance) or 24, 4) + math.max(size.X, size.Y, size.Z) * 0.8
cam.CFrame = CFrame.lookAt(center + Vector3.new(distance * 0.7, distance * 0.6, distance * 0.7), center)
BF.selection:Set({ subject })
return { target = subject:GetFullName(), position = tostring(cam.CFrame.Position) }
`;

const UNDO = `
local count = math.max(1, math.min(math.floor(tonumber(ARGS.count) or 1), 50))
local done = 0
for _ = 1, count do
  local ok = pcall(function() BF.history:Undo() end)
  if not ok then break end
  done += 1
end
if done == 0 then error("Impossible d'annuler depuis le plugin (ChangeHistoryService a refusé). Utilise Ctrl+Z dans Studio.") end
return { undone = done }
`;

const REDO = `
local count = math.max(1, math.min(math.floor(tonumber(ARGS.count) or 1), 50))
local done = 0
for _ = 1, count do
  local ok = pcall(function() BF.history:Redo() end)
  if not ok then break end
  done += 1
end
if done == 0 then error("Impossible de rétablir depuis le plugin (ChangeHistoryService a refusé). Utilise Ctrl+Y dans Studio.") end
return { redo = done }
`;

const PLAY = `
local running = BF.run:IsRunning()
if ARGS.is_start == true then
  if running then return { playing = true, already = true } end
  local ok, err = pcall(function() BF.run:Run() end)
  if not ok then
    error("Le plugin n'a pas pu lancer le playtest (" .. tostring(err) .. "). Vérifie que Studio est en mode Édition et réessaie.")
  end
  local started = os.clock()
  while not BF.run:IsRunning() and os.clock() - started < 10 do task.wait(0.2) end
  return { playing = BF.run:IsRunning() }
end
if not running then return { playing = false, already = true } end
local ok, err = pcall(function() BF.run:Stop() end)
if not ok then
  error("Le plugin n'a pas pu arrêter le playtest (" .. tostring(err) .. "). Arrête-le avec le bouton Stop de Studio et réessaie.")
end
local stopped = os.clock()
while BF.run:IsRunning() and os.clock() - stopped < 10 do task.wait(0.2) end
return { playing = BF.run:IsRunning() }
`;

const CONSOLE = `
local limit = math.max(1, math.min(tonumber(ARGS.limit) or 60, 500))
local ok, history = pcall(function() return BF.logs:GetLogHistory() end)
if not ok then error("Impossible de lire la console de Studio.") end
local out = {}
for i = math.max(1, #history - limit + 1), #history do
  local entry = history[i]
  local kind = "Output"
  pcall(function() kind = entry.messageType.Name end)
  out[#out + 1] = { type = kind, text = tostring(entry.message) }
end
return { count = #out, entries = out }
`;

/* ------------------------------------------------------------------ *
 * Assets et plugins
 * ------------------------------------------------------------------ */

const INSERT_ASSET = `
local id = tonumber(ARGS.asset_id)
if not id then error("asset_id doit être un nombre (ex. 1234567).") end
local parent = ARGS.parent and BF.resolve(ARGS.parent) or workspace
local ok, model = pcall(function() return BF.insert:LoadAsset(id) end)
if not ok or not model then
  error("Impossible de charger l'asset " .. tostring(id) .. " : " .. tostring(model) .. " (asset privé, supprimé, ou pas un modèle).")
end
local placed
BF.record("BloxForge · insertion asset " .. tostring(id), function()
  placed = model
  local kids = model:GetChildren()
  if #kids == 1 and model:IsA("Model") and model.Name == "Model" then placed = kids[1] end
  if ARGS.name then placed.Name = ARGS.name end
  placed.Parent = parent
end)
return { path = placed:GetFullName(), class = placed.ClassName }
`;

const LIST_PLUGINS = `
local out = {}
for _, window in ipairs(BF.gui:GetChildren()) do
  local okTitle, title = pcall(function() return window.Title end)
  local okEnabled, enabled = pcall(function() return window.Enabled end)
  title = (okTitle and title ~= "" and title) or window.Name
  out[#out + 1] = {
    plugin = string.match(title, "^([^%-–]+)") or title,
    title = title,
    window = window.Name,
    className = window.ClassName,
    enabled = (okEnabled and enabled) or false,
  }
end
table.sort(out, function(a, b) return a.title < b.title end)
local installed = nil
pcall(function()
  local manager = game:GetService("PluginManager")
  local list = manager:GetInstalledPlugins()
  installed = {}
  for _, item in ipairs(list) do
    local ok, name = pcall(function() return item.Name or item.Title end)
    installed[#installed + 1] = ok and tostring(name) or tostring(item)
  end
end)
return {
  count = #out,
  windows = out,
  installed = installed,
  note = "Pour ouvrir/fermer une fenêtre de plugin et lire son contenu : plugin_windows puis set_plugin_window.",
}
`;

const PLUGIN_WINDOWS = `
local function dump(inst, depth, maxDepth)
  if depth > maxDepth then return nil end
  local node = { name = inst.Name, class = inst.ClassName }
  local okText, text = pcall(function() return inst.Text end)
  if okText and type(text) == "string" and text ~= "" then node.text = string.sub(text, 1, 500) end
  local okVisible, visible = pcall(function() return inst.Visible end)
  if okVisible and visible ~= nil then node.visible = visible end
  if inst:IsA("GuiButton") then node.button = true end
  if inst:IsA("TextBox") then node.textbox = true end
  if inst:IsA("ScrollingFrame") then
    local ok, canvas = pcall(function() return inst.CanvasPosition end)
    if ok then node.canvasPosition = tostring(canvas) end
  end
  local kids = {}
  for _, child in ipairs(inst:GetChildren()) do
    if child:IsA("GuiObject") then
      local sub = dump(child, depth + 1, maxDepth)
      if sub then kids[#kids + 1] = sub end
    end
  end
  if #kids > 0 then node.children = kids end
  return node
end
local maxDepth = math.max(1, math.min(math.floor(tonumber(ARGS.depth) or 4), 8))
local out = {}
for _, window in ipairs(BF.gui:GetChildren()) do
  local okTitle, title = pcall(function() return window.Title end)
  title = (okTitle and title ~= "" and title) or window.Name
  if not ARGS.title or string.find(title:lower(), ARGS.title:lower(), 1, true) then
    local okEnabled, enabled = pcall(function() return window.Enabled end)
    out[#out + 1] = {
      name = window.Name,
      title = title,
      className = window.ClassName,
      enabled = (okEnabled and enabled) or false,
      ui = (ARGS.ui ~= false) and dump(window, 0, maxDepth) or nil,
    }
  end
end
if #out == 0 then
  return { count = 0, windows = {}, note = "Aucune fenêtre de plugin ne correspond. Ouvre-la depuis Studio (onglet Plugins) ou utilise set_plugin_window avec visible = true." }
end
return { count = #out, windows = out }
`;

const SET_PLUGIN_WINDOW = `
local needle = tostring(ARGS.title or ""):lower()
if needle == "" then error("Indique le titre de la fenêtre de plugin.") end
local found
for _, window in ipairs(BF.gui:GetChildren()) do
  local okTitle, title = pcall(function() return window.Title end)
  title = (okTitle and title ~= "" and title) or window.Name
  if title:lower() == needle or string.find(title:lower(), needle, 1, true) then
    found = window
    break
  end
end
if not found then error("Fenêtre de plugin introuvable : " .. tostring(ARGS.title)) end
if ARGS.visible ~= nil then pcall(function() found.Enabled = ARGS.visible end) end
local changed, errors = {}, {}
for relPath, props in pairs(ARGS.properties or {}) do
  local node = found
  if relPath ~= "" and relPath ~= "." then
    for part in string.gmatch(relPath, "[^/]+") do
      node = node and node:FindFirstChild(part)
    end
  end
  if node then
    local result = BF.setProps(node, props)
    for _, key in ipairs(result.set) do changed[#changed + 1] = relPath .. " : " .. key end
    for _, err in ipairs(result.errors) do errors[#errors + 1] = relPath .. " : " .. err end
  else
    errors[#errors + 1] = relPath .. " : chemin introuvable dans la fenêtre"
  end
end
local okEnabled, enabled = pcall(function() return found.Enabled end)
return { title = ARGS.title, enabled = (okEnabled and enabled) or false, changed = changed, errors = errors }
`;

/* ------------------------------------------------------------------ *
 * Lots et écritures sûres
 * ------------------------------------------------------------------ */

/** Exécute plusieurs outils Studio dans une seule étape d'annulation (un seul Ctrl+Z au final). */
const BATCH = `
local steps = ARGS.steps or {}
local label = ARGS.label or "BloxForge · lot"
local compile = loadstring or load
if not compile then error("loadstring est indisponible dans ce Studio : impossible d'exécuter un lot.") end
local results = {}
local realRecord = BF.record
local outerError
BF.record(label, function()
  -- Les outils appelés ne créent pas leur propre étape : tout le lot = un seul Ctrl+Z.
  BF.record = function(_, fn)
    return fn()
  end
  local ok, err = pcall(function()
    for index, step in ipairs(steps) do
      local entry = { index = index, tool = step.tool }
      local done, failure = pcall(function()
        local chunk, compileError = compile("return function(ARGS)\\n" .. step.code .. "\\nend", "=bloxforge_batch")
        if not chunk then
          error("compilation : " .. tostring(compileError))
        end
        entry.value = chunk()(step.args or {})
      end)
      entry.ok = done
      if not done then entry.error = tostring(failure) end
      results[#results + 1] = entry
    end
  end)
  BF.record = realRecord
  if not ok then outerError = tostring(err) end
end)
if outerError then error(outerError) end
local failed = 0
for _, entry in ipairs(results) do
  if not entry.ok then failed += 1 end
end
return { label = label, count = #results, ok = #results - failed, failed = failed, steps = results }
`;

/** Outils qui ne peuvent pas entrer dans un lot (état, historique, MCP officiel, playtest). */
const BATCH_BLOCKED = new Set([
  "studio_status",
  "reload_custom_tools",
  "batch",
  "diff_script",
  "official_tools",
  "official_call",
  "fx_catalog",
  "fx_register",
  "run_directives",
  "start_stop_play",
  "undo",
  "redo",
]);

/* ------------------------------------------------------------------ *
 * Catalogue
 * ------------------------------------------------------------------ */

const TOOLS = [
  {
    name: "studio_status",
    description:
      "État du pont BloxForge Studio : version, Studios Roblox ouverts et connectés (place, mode édition/test), occupation. À appeler en premier si un autre outil dit que Studio n'est pas connecté.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    js: true,
  },
  {
    name: "run_luau",
    description:
      "Exécute du Luau arbitraire DANS le plugin Studio (contexte plugin : game, workspace, plugin, Selection, ChangeHistoryService, PluginGuiService…). La valeur de retour du chunk est renvoyée en JSON, avec les print() qu'il a produits. Aides disponibles : BF.resolve(\"Workspace.Foo\"), BF.ser(valeur), BF.setProps(instance, table), BF.props(instance), BF.decode(valeur), BF.record(nom, fonction), BF.c (CollectionService), BF.selection, BF.history, BF.run, BF.logs, BF.gui, BF.insert. Les arguments JSON arrivent dans ARGS.",
    inputSchema: {
      type: "object",
      properties: {
        code: str("Code Luau à exécuter. Exemple : return { parts = #workspace:GetChildren() }"),
        args: obj("Valeurs JSON accessibles dans le code via ARGS (ex. ARGS.nom)."),
        studio_id: STUDIO,
        timeout: num("Délai maximum en millisecondes (2000 à 120000, défaut 25000)."),
      },
      required: ["code"],
      additionalProperties: false,
    },
    code: (args) => args.code,
    raw: true,
    timeout: (args) => (Number(args.timeout) > 0 ? Number(args.timeout) : 25000),
  },
  {
    name: "get_tree",
    description: "Arborescence compacte d'une partie du jeu (noms, classes, chemins complets, tags, attributs). Par défaut depuis game, profondeur 3.",
    inputSchema: {
      type: "object",
      properties: {
        path: str("Racine (défaut « game »). Ex. Workspace, ReplicatedStorage, Workspace.Map"),
        depth: num("Profondeur (0 à 10, défaut 3)."),
        kids: num("Enfants détaillés par nœud (défaut 60)."),
        studio_id: STUDIO,
      },
      additionalProperties: false,
    },
    code: () => TREE,
  },
  {
    name: "find_instances",
    description: "Cherche des instances dans Studio par classe, nom, chemin, tag ou attribut. Utilise-le pour retrouver un objet avant de le modifier.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "object",
          description: "Critères (tous doivent correspondre) : class, name, path, tag, attribute, value.",
          properties: { class: str("Classe ou classe parente (ex. BasePart, Model, Script)."), name: str("Fragment du nom (insensible à la casse)."), path: str("Fragment du chemin complet."), tag: str("Tag CollectionService."), attribute: str("Nom d'attribut présent."), value: str("Valeur attendue de l'attribut.") },
          additionalProperties: false,
        },
        root: str("Racine de la recherche (défaut game)."),
        limit: num("Nombre maximum de résultats (défaut 40)."),
        studio_id: STUDIO,
      },
      required: ["query"],
      additionalProperties: false,
    },
    code: () => FIND,
  },
  {
    name: "inspect_instance",
    description: "Détail d'une instance : classe, propriétés utiles, attributs, tags, enfants, longueur du source pour un script.",
    inputSchema: {
      type: "object",
      properties: {
        path: str("Chemin complet (ex. Workspace.Map.Spawn) ou relatif depuis game."),
        properties: arr("Noms de propriétés précis à lire (sinon sélection automatique).", { type: "string" }),
        studio_id: STUDIO,
      },
      required: ["path"],
      additionalProperties: false,
    },
    code: () => INSPECT,
  },
  {
    name: "get_properties",
    description: "Lit des propriétés précises d'une instance.",
    inputSchema: {
      type: "object",
      properties: { path: str("Chemin de l'instance."), names: arr("Propriétés à lire.", { type: "string" }), studio_id: STUDIO },
      required: ["path", "names"],
      additionalProperties: false,
    },
    code: () => GET_PROPS,
  },
  {
    name: "set_properties",
    description:
      "Modifie des propriétés d'une instance (une seule étape d'annulation Studio). Valeurs : nombres, booléens, chaînes, ou « Vector3(1, 2, 3) », « CFrame(...) », « #ff8800 », « UDim2(...) », { \"instance\": \"Workspace.Foo\" }, { \"enum\": \"Material.Neon\" }. Un nombre sur une propriété *Id devient rbxassetid://.",
    inputSchema: {
      type: "object",
      properties: {
        path: str("Chemin de l'instance."),
        properties: obj("Objet { propriété: valeur }."),
        studio_id: STUDIO,
      },
      required: ["path", "properties"],
      additionalProperties: false,
    },
    code: () => SET_PROPS,
  },
  {
    name: "create_instance",
    description: "Crée une instance (Part, Model, Folder, Script, UI…) dans Studio, avec propriétés et parent.",
    inputSchema: {
      type: "object",
      properties: {
        class: str("Classe à créer (ex. Part, Model, Folder, TextLabel, Script, RemoteEvent)."),
        parent: str("Chemin du parent (défaut Workspace)."),
        name: str("Nom de l'instance."),
        properties: obj("Propriétés initiales."),
        studio_id: STUDIO,
      },
      required: ["class"],
      additionalProperties: false,
    },
    code: () => CREATE,
  },
  {
    name: "delete_instance",
    description: "Supprime une instance (annulable avec undo).",
    inputSchema: { type: "object", properties: { path: str("Chemin de l'instance."), studio_id: STUDIO }, required: ["path"], additionalProperties: false },
    code: () => DELETE,
  },
  {
    name: "clone_instance",
    description: "Duplique une instance (et ses descendants) sous un parent.",
    inputSchema: {
      type: "object",
      properties: { path: str("Instance à copier."), parent: str("Parent du clone (défaut : même parent)."), name: str("Nom du clone."), studio_id: STUDIO },
      required: ["path"],
      additionalProperties: false,
    },
    code: () => CLONE,
  },
  {
    name: "move_instance",
    description: "Déplace une ou plusieurs instances sous un nouveau parent.",
    inputSchema: {
      type: "object",
      properties: { paths: arr("Chemins à déplacer.", { type: "string" }), parent: str("Nouveau parent."), studio_id: STUDIO },
      required: ["paths", "parent"],
      additionalProperties: false,
    },
    code: () => MOVE,
  },
  {
    name: "set_attributes",
    description: "Écrit des attributs sur une instance (les agents s'en servent pour laisser des notes dans la scène).",
    inputSchema: {
      type: "object",
      properties: { path: str("Chemin de l'instance."), attributes: obj("Objet { nom: valeur }."), studio_id: STUDIO },
      required: ["path", "attributes"],
      additionalProperties: false,
    },
    code: () => SET_ATTRS,
  },
  {
    name: "set_tags",
    description: "Ajoute ou retire des tags CollectionService sur une instance.",
    inputSchema: {
      type: "object",
      properties: { path: str("Chemin de l'instance."), add: arr("Tags à ajouter.", { type: "string" }), remove: arr("Tags à retirer.", { type: "string" }), studio_id: STUDIO },
      required: ["path"],
      additionalProperties: false,
    },
    code: () => SET_TAGS,
  },
  {
    name: "get_selection",
    description: "Instances sélectionnées dans Studio.",
    inputSchema: { type: "object", properties: { studio_id: STUDIO }, additionalProperties: false },
    code: () => GET_SELECTION,
  },
  {
    name: "set_selection",
    description: "Sélectionne des instances dans Studio (l'utilisateur voit la sélection dans l'Explorer).",
    inputSchema: {
      type: "object",
      properties: { paths: arr("Chemins à sélectionner.", { type: "string" }), studio_id: STUDIO },
      required: ["paths"],
      additionalProperties: false,
    },
    code: () => SET_SELECTION,
  },
  {
    name: "list_scripts",
    description: "Liste les scripts présents dans Studio (chemin, classe, nombre de lignes), y compris ceux créés à la main.",
    inputSchema: { type: "object", properties: { path: str("Racine (défaut game)."), studio_id: STUDIO }, additionalProperties: false },
    code: () => LIST_SCRIPTS,
  },
  {
    name: "read_script",
    description: "Lit le source d'un script dans Studio (avec numéros de ligne optionnels).",
    inputSchema: {
      type: "object",
      properties: {
        path: str("Chemin du script."),
        start_line: num("Première ligne (1 par défaut)."),
        max_lines: num("Nombre de lignes maximum (2000 par défaut)."),
        studio_id: STUDIO,
      },
      required: ["path"],
      additionalProperties: false,
    },
    code: () => READ_SCRIPT,
  },
  {
    name: "write_script",
    description:
      "Écrit le source d'un script dans Studio (une étape d'annulation). Peut créer le script si create_class est fourni. Ne touche pas aux dossiers synchronisés par Rojo (.TS), qui sont réécrits par la compilation.",
    inputSchema: {
      type: "object",
      properties: {
        path: str("Chemin du script (ex. ServerScriptService.ResetHandler)."),
        source: str("Source Luau complet."),
        create_class: str("Classe à créer si le script n'existe pas (Script, LocalScript, ModuleScript)."),
        studio_id: STUDIO,
      },
      required: ["path", "source"],
      additionalProperties: false,
    },
    code: () => WRITE_SCRIPT,
    timeout: () => 40000,
  },
  {
    name: "grep_scripts",
    description: "Cherche du texte (ou une expression Lua si regex = true) dans le source de tous les scripts de Studio.",
    inputSchema: {
      type: "object",
      properties: {
        pattern: str("Texte à chercher."),
        path: str("Racine de la recherche (défaut game)."),
        regex: bool("Traiter pattern comme une expression Lua (défaut false : texte simple)."),
        limit: num("Nombre maximum de résultats (défaut 40)."),
        studio_id: STUDIO,
      },
      required: ["pattern"],
      additionalProperties: false,
    },
    code: () => GREP,
  },
  {
    name: "get_camera",
    description: "Position et orientation de la caméra de Studio.",
    inputSchema: { type: "object", properties: { studio_id: STUDIO }, additionalProperties: false },
    code: () => GET_CAMERA,
  },
  {
    name: "focus_camera",
    description: "Cadre la caméra de Studio sur une instance (ou une position) et la sélectionne, pour voir le résultat.",
    inputSchema: {
      type: "object",
      properties: {
        path: str("Instance à cadrer."),
        position: str("Position « Vector3(x, y, z) » si pas d'instance."),
        distance: num("Recul de la caméra."),
        studio_id: STUDIO,
      },
      additionalProperties: false,
    },
    code: () => FOCUS_CAMERA,
  },
  {
    name: "undo",
    description: "Annule la ou les dernières modifications faites dans Studio.",
    inputSchema: { type: "object", properties: { count: num("Nombre d'annulations (défaut 1)."), studio_id: STUDIO }, additionalProperties: false },
    code: () => UNDO,
  },
  {
    name: "redo",
    description: "Rétablit les modifications annulées dans Studio.",
    inputSchema: { type: "object", properties: { count: num("Nombre de rétablissements (défaut 1)."), studio_id: STUDIO }, additionalProperties: false },
    code: () => REDO,
  },
  {
    name: "start_stop_play",
    description:
      "Lance (is_start = true) ou arrête (is_start = false) le test du jeu dans Studio, et attend que Studio bascule. Pour arrêter le jeu dès que tu as fini : les autres agents attendent que Studio soit libre.",
    inputSchema: {
      type: "object",
      properties: { is_start: bool("true = lancer le test, false = l'arrêter."), studio_id: STUDIO },
      required: ["is_start"],
      additionalProperties: false,
    },
    code: () => PLAY,
    timeout: () => 45000,
  },
  {
    name: "get_console_output",
    description: "Dernières lignes de la console de Studio (print, avertissements, erreurs). À lire après un playtest.",
    inputSchema: { type: "object", properties: { limit: num("Nombre de lignes (défaut 60)."), studio_id: STUDIO }, additionalProperties: false },
    code: () => CONSOLE,
  },
  {
    name: "insert_asset",
    description: "Insère un modèle Roblox (ID d'asset) dans la scène, sous un parent, avec un nom.",
    inputSchema: {
      type: "object",
      properties: { asset_id: num("ID de l'asset (modèle)."), parent: str("Parent (défaut Workspace)."), name: str("Nom après insertion."), studio_id: STUDIO },
      required: ["asset_id"],
      additionalProperties: false,
    },
    code: () => INSERT_ASSET,
    timeout: () => 45000,
  },
  {
    name: "list_studio_plugins",
    description: "Plugins installés dans Studio et fenêtres de plugins (PluginGuiService) avec leur état. Sert à utiliser les plugins de l'utilisateur comme le reste de Studio.",
    inputSchema: { type: "object", properties: { studio_id: STUDIO }, additionalProperties: false },
    code: () => LIST_PLUGINS,
  },
  {
    name: "plugin_windows",
    description:
      "Lit les fenêtres des plugins Studio : titre, état, et arbre des contrôles (textes, champs, boutons, visibilité). Permet de comprendre et piloter un plugin sans cliquer (les clics ne sont pas simulables : modifie Text/Visible/Enabled ou demande à l'utilisateur).",
    inputSchema: {
      type: "object",
      properties: { title: str("Filtre sur le titre de la fenêtre."), depth: num("Profondeur de l'arbre (défaut 4)."), ui: bool("false pour ne lister que les fenêtres."), studio_id: STUDIO },
      additionalProperties: false,
    },
    code: () => PLUGIN_WINDOWS,
  },
  {
    name: "set_plugin_window",
    description:
      "Ouvre/ferme une fenêtre de plugin (visible) et/ou modifie des contrôles dedans. properties = { \"chemin/dans/la/fenetre\": { \"Text\": \"…\", \"Visible\": true } } ; \"\" ou \".\" pour la fenêtre elle-même.",
    inputSchema: {
      type: "object",
      properties: {
        title: str("Titre de la fenêtre (correspondance partielle)."),
        visible: bool("true = ouvrir, false = fermer."),
        properties: obj("Contrôles à modifier."),
        studio_id: STUDIO,
      },
      required: ["title"],
      additionalProperties: false,
    },
    code: () => SET_PLUGIN_WINDOW,
  },
  {
    name: "reload_custom_tools",
    description:
      "Recharge les outils personnalisés de l'utilisateur (.blocforge/mcp-tools.json du jeu et studio-tools.json global) sans redémarrer l'agent. Les nouveaux outils apparaissent dans tools/list.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    js: true,
  },
  {
    name: "fx_catalog",
    description:
      "Catalogue des effets du jeu (SFX + VFX) : identité (univers, palette, volume maître), rôles avec volumes et fréquences recommandés, effets déjà enregistrés (son + VFX + moment), sons disponibles dans assets/ avec leur ID Roblox, alertes de cohérence, et directives « @ » trouvées dans les scripts. À appeler AVANT de créer, choisir ou modifier un son ou un effet visuel.",
    inputSchema: {
      type: "object",
      properties: { directives: bool("Inclure les directives @ des scripts (défaut true).") },
      additionalProperties: false,
    },
    js: true,
    execute: async (args) => {
      const data = fx.read(process.cwd());
      const payload = { ...data, directives: args.directives === false ? undefined : fx.directives(process.cwd()) };
      return JSON.stringify(payload, null, 2);
    },
  },
  {
    name: "fx_register",
    description:
      "Enregistre ou met à jour un effet dans .blocforge/fx.json / fx.md : même identifiant pour le son et le VFX, rôle (feedback, reward, impact, danger, ui, ambient), moment de déclenchement, fichier de son, ID Roblox, volume, nombre de variantes, preset VFX, couleurs et intensité. Peut aussi définir l'identité du jeu (univers, style sonore, palette). Valide la cohérence et renvoie les alertes à corriger. À appeler après chaque son ou VFX créé.",
    inputSchema: {
      type: "object",
      properties: {
        effect: obj("Effet : { id, when, role, sound: { file, assetId, volume, variants, pitch }, vfx: { preset, colors, intensity, lifetime }, tags, notes }."),
        identity: obj("Identité (optionnelle) : { world, soundStyle, colors, masterVolume, notes }."),
      },
      required: ["effect"],
      additionalProperties: false,
    },
    js: true,
    execute: async (args) => JSON.stringify(fx.register(process.cwd(), args || {}), null, 2),
  },
  {
    name: "run_directives",
    description:
      "Exécute dans Roblox Studio les directives « @ » écrites dans les scripts du projet : -- @vfx sparkle at=Workspace.Coin sound=coin_pickup color=#ffcc33 (effet visuel + son au même endroit), -- @sound coin_pickup at=Workspace.Coin volume=0.45 (joue un son), -- @plugin \"Particle Studio\" open | set Rate=64 (pilote la fenêtre d'un plugin installé). dry_run=true liste les commandes sans les exécuter. Les commandes personnalisées viennent de .blocforge/plugin-commands.json.",
    inputSchema: {
      type: "object",
      properties: {
        dry_run: bool("true = lister seulement les directives (défaut false)."),
        file: str("Ne garder que les directives d'un fichier (fragment du chemin)."),
        studio_id: STUDIO,
      },
      additionalProperties: false,
    },
    js: true,
    execute: async (args, ctx) => {
      const plans = fx.directives(process.cwd()).filter((d) => !args.file || d.file.includes(String(args.file)));
      if (args.dry_run) return JSON.stringify({ dry_run: true, count: plans.length, directives: plans }, null, 2);
      if (!plans.length) return JSON.stringify({ count: 0, hint: "Aucune directive : écris par exemple -- @vfx sparkle at=Workspace.Coin dans un script du projet." }, null, 2);
      const code = `local handler = BF.commands[ARGS.command]\nif not handler then error("Commande Studio inconnue : " .. tostring(ARGS.command) .. ". Mets à jour le plugin BloxForge (il est réinstallé au démarrage de BloxForge).") end\nreturn handler(ARGS.args or {})`;
      const results = [];
      for (const plan of plans) {
        const luauArgs = plan.customCode ? plan.args : { command: plan.command, args: plan.args };
        const r = await ctx.exec(plan.customCode || code, luauArgs, args.studio_id, 20000);
        results.push({
          file: plan.file,
          line: plan.line,
          directive: plan.raw,
          command: plan.command,
          ok: !!(r && r.ok !== false),
          value: r && r.value,
          error: r && r.error,
        });
      }
      return JSON.stringify({ count: results.length, ok: results.filter((r) => r.ok).length, results }, null, 2);
    },
  },
  {
    name: "batch",
    description:
      "Exécute plusieurs outils Studio en UNE seule étape d'annulation (un seul Ctrl+Z annule tout le lot). À utiliser dès deux modifications : une construction complète (décor + props + scripts) devient un seul point de retour. Chaque étape est { tool, args } et reçoit son propre rapport ; une étape en erreur n'arrête pas les suivantes. Les outils d'état, l'historique (undo/redo) et le playtest sont refusés dans un lot.",
    inputSchema: {
      type: "object",
      properties: {
        label: str("Nom du lot, visible dans l'historique Studio (défaut « BloxForge · lot »)."),
        steps: arr("Étapes { tool, args }, 50 maximum, exécutées dans l'ordre.", {
          type: "object",
          properties: { tool: str("Outil à exécuter (set_properties, create_instance, write_script…)."), args: obj("Arguments de cet outil.") },
          required: ["tool"],
          additionalProperties: false,
        }),
        studio_id: STUDIO,
        timeout: num("Délai maximum du lot en millisecondes (défaut 60000, max 120000)."),
      },
      required: ["steps"],
      additionalProperties: false,
    },
    js: true,
    execute: async (args, ctx) => {
      const steps = Array.isArray(args.steps) ? args.steps : [];
      if (!steps.length) throw new Error("Indique au moins une étape dans steps : [{ tool, args }].");
      if (steps.length > 50) throw new Error(`Trop d'étapes (${steps.length}) : 50 maximum par lot.`);
      const compiled = steps.map((step, index) => {
        const name = String((step && step.tool) || "").trim();
        const stepArgs = step && step.args && typeof step.args === "object" ? step.args : {};
        const tool = TOOLS.find((t) => t.name === name);
        if (!tool) throw new Error(`Étape ${index + 1} : outil inconnu « ${name} ».`);
        if (BATCH_BLOCKED.has(name) || tool.js || typeof tool.execute === "function" || typeof tool.code !== "function") {
          throw new Error(`Étape ${index + 1} : « ${name} » ne peut pas entrer dans un lot (appelle-le directement).`);
        }
        const luauArgs = { ...(tool.raw ? stepArgs.args || {} : stepArgs) };
        delete luauArgs.studio_id;
        return { tool: name, code: tool.code(stepArgs), args: luauArgs };
      });
      const timeout = Math.max(5000, Math.min(Number(args.timeout) || 60000, 120000));
      const r = await ctx.exec(BATCH, { steps: compiled, label: args.label || "BloxForge · lot" }, args.studio_id, timeout);
      if (!r || r.ok === false) throw new Error((r && r.error) || "Lot refusé par Studio.");
      const text = JSON.stringify(r.value || {}, null, 2);
      return r.logs && r.logs.length ? `${text}\n\nstudioOutput :\n${r.logs.join("\n")}` : text;
    },
  },
  {
    name: "diff_script",
    description:
      "Compare un nouveau source avec le script actuel DANS Studio et renvoie un diff unifié (lignes préfixées -/+, blocs @@). apply=false par défaut : rien n'est modifié. À utiliser avant toute réécriture de script ; avec apply=true, écrit après comparaison (une étape d'annulation).",
    inputSchema: {
      type: "object",
      properties: {
        path: str("Chemin du script dans Studio."),
        source: str("Nouveau source complet à comparer."),
        apply: bool("true = écrire après comparaison (défaut false : aperçu seulement)."),
        create_class: str("Classe à créer si le script n'existe pas (Script, LocalScript, ModuleScript)."),
        context: num("Lignes de contexte autour des changements (défaut 3)."),
        studio_id: STUDIO,
      },
      required: ["path", "source"],
      additionalProperties: false,
    },
    js: true,
    execute: async (args, ctx) => {
      const target = String(args.path || "").trim();
      if (!target) throw new Error("Indique le chemin du script (path).");
      const source = String(args.source == null ? "" : args.source);
      const read = await ctx.exec(READ_SCRIPT, { path: target, max_lines: 5000 }, args.studio_id, 30000);
      let before = "";
      let exists = true;
      if (!read || read.ok === false) {
        if (!args.create_class) throw new Error((read && read.error) || `Script introuvable : ${target}`);
        exists = false;
      } else before = String((read.value && read.value.source) || "");
      const d = diffLines(before, source, { context: args.context });
      const base = { path: target, exists, applied: false, identical: d.identical, added: d.added, removed: d.removed, hunks: d.hunks };
      if (args.apply && !d.identical) {
        const written = await ctx.exec(WRITE_SCRIPT, { path: target, source, create_class: args.create_class }, args.studio_id, 40000);
        if (!written || written.ok === false) throw new Error((written && written.error) || "Écriture refusée par Studio.");
        return JSON.stringify(
          { ...base, applied: true, created: !!(written.value && written.value.created), lines: written.value && written.value.lines, diff: d.diff },
          null,
          2,
        );
      }
      return JSON.stringify(
        {
          ...base,
          note: d.tooLarge ? d.note : d.identical ? "Aucune différence : rien à écrire." : "Aperçu seulement : relance avec apply=true pour écrire.",
          diff: d.diff,
        },
        null,
        2,
      );
    },
  },
  {
    name: "official_tools",
    description:
      "Liste les outils du MCP officiel de Roblox Studio utilisables via official_call. Ils couvrent ce que le plugin ne sait pas faire : assets générés par IA (mesh, matériau, texture, animation, avatar, modèle procédural), captures d'écran, assets du Creator Store, sauvegarde de la place, Open Cloud.",
    inputSchema: { type: "object", properties: { refresh: bool("true = relire la liste (après une mise à jour de Studio).") }, additionalProperties: false },
    js: true,
    execute: async (args) => {
      const state = official.describe();
      if (!state.available) return JSON.stringify({ available: false, ...state }, null, 2);
      const tools = await official.list(args.refresh === true);
      return JSON.stringify(
        { available: true, path: state.path, count: tools.length, tools: tools.map((t) => ({ name: t.name, description: t.description })) },
        null,
        2,
      );
    },
  },
  {
    name: "official_call",
    description:
      "Appelle un outil du MCP officiel de Roblox Studio depuis le MCP BloxForge (assets générés par IA, capture d'écran, Creator Store, Open Cloud, sauvegarde de la place). Réserve-le à ce que nos outils ne font pas : scène, scripts, console et playtest passent par les outils BloxForge, annulables et filtrés. start_stop_play est refusé ici : utilise notre outil dédié.",
    inputSchema: {
      type: "object",
      properties: {
        tool: str("Nom exact de l'outil officiel (voir official_tools)."),
        arguments: obj("Arguments transmis tels quels à l'outil officiel."),
        timeout: num("Délai maximum en millisecondes (défaut 180000, max 600000) : une génération 3D est longue."),
      },
      required: ["tool"],
      additionalProperties: false,
    },
    js: true,
    execute: async (args) => {
      const tool = String(args.tool || "").trim();
      if (!tool) throw new Error("Indique le nom de l'outil officiel (voir official_tools).");
      if (tool === "start_stop_play") {
        throw new Error("Le playtest passe par notre outil start_stop_play : BloxForge gère « lancement désactivé » et la file d'attente des agents.");
      }
      const r = await official.call(tool, args.arguments || {}, args.timeout);
      const payload = { tool, isError: r.isError, result: r.json === null ? r.text : r.json };
      if (r.isError) throw new Error(typeof payload.result === "string" ? payload.result : JSON.stringify(payload.result, null, 2));
      return JSON.stringify(payload, null, 2);
    },
  },
];

module.exports = { TOOLS, byName: new Map(TOOLS.map((t) => [t.name, t])), builtinNames: TOOLS.map((t) => t.name) };
