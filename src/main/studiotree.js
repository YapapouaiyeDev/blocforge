const playwatch = require("./playwatch");

/**
 * Capture légère de l'Explorer de Roblox Studio (lecture seule), via le serveur MCP officiel de Studio.
 *
 * Pour chaque instance pertinente : Name, ClassName, Attributes, Tags CollectionService (et Value des *Value).
 * Pas de CFrame, MeshId ni propriétés visuelles. Les pièces, soudures, attachments, décorations… sans attribut
 * ni tag sont résumés par parent (« 12× Part »), les frères identiques répétés aussi : la carte reste petite
 * même pour une grosse map. Les dossiers synchronisés par Rojo ne sont pas détaillés (le code local fait foi).
 *
 * Format compact d'un nœud : { n: Name, c: ClassName, a?: Attributes, t?: Tags, v?: Value,
 *                              k?: enfants, x?: { Classe: nombre } résumés, m?: nombre non détaillé, s?: 1 synchronisé }
 */
const SERVICES = ["Workspace", "ReplicatedFirst", "ReplicatedStorage", "ServerScriptService", "ServerStorage", "StarterGui", "StarterPack", "StarterPlayer", "Teams", "SoundService"];

function exporterSource(skipPaths, limits = {}) {
  const lua = (s) => `"${String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  return `
local HttpService = game:GetService("HttpService")
local CollectionService = game:GetService("CollectionService")
local SERVICES = { ${SERVICES.map(lua).join(", ")} }
local SKIP = { ${skipPaths.map((p) => `[${lua(p)}] = true`).join(", ")} }
local MAX_NODES, MAX_DEPTH, MAX_KIDS, MAX_SAME = ${limits.maxNodes || 2500}, ${limits.maxDepth || 12}, ${limits.maxKids || 150}, 3
local NOISE = { "BasePart", "Attachment", "JointInstance", "WeldConstraint", "NoCollisionConstraint", "Constraint",
	"DataModelMesh", "FaceInstance", "SurfaceAppearance", "UIComponent", "TouchTransmitter", "Light", "ParticleEmitter",
	"Beam", "Trail", "Fire", "Smoke", "Sparkles", "Highlight", "Atmosphere", "Sky", "Clouds", "PostEffect" }
local IGNORE = { Camera = true, Terrain = true }
local count, truncated = 0, false

local function isNoise(inst)
	for _, c in NOISE do
		if inst:IsA(c) then return true end
	end
	return false
end

local function ser(v)
	local t = typeof(v)
	if t == "string" then return #v > 80 and (string.sub(v, 1, 80) .. "…") or v end
	if t == "number" then
		if v ~= v or v == math.huge or v == -math.huge then return tostring(v) end
		return math.floor(v * 1000 + 0.5) / 1000
	end
	if t == "boolean" then return v end
	if t == "Vector3" then return string.format("Vector3(%g, %g, %g)", v.X, v.Y, v.Z) end
	if t == "Vector2" then return string.format("Vector2(%g, %g)", v.X, v.Y) end
	if t == "Color3" then return "#" .. v:ToHex() end
	if t == "BrickColor" then return "BrickColor(" .. v.Name .. ")" end
	if t == "EnumItem" then return tostring(v) end
	if t == "Instance" then return v:GetFullName() end
	if t == "UDim2" or t == "UDim" or t == "NumberRange" then return t .. "(" .. tostring(v) .. ")" end
	return t
end

local function walk(inst, path, depth)
	local node = { n = inst.Name, c = inst.ClassName }
	local attrs = inst:GetAttributes()
	if next(attrs) then
		local a = {}
		for k, v in attrs do a[k] = ser(v) end
		node.a = a
	end
	local tags = CollectionService:GetTags(inst)
	if #tags > 0 then node.t = tags end
	if inst:IsA("ValueBase") then
		local ok, v = pcall(function() return (inst :: any).Value end)
		if ok and v ~= nil then node.v = ser(v) end
	end
	if SKIP[path] then
		node.s = 1
		return node
	end
	local kids = inst:GetChildren()
	if #kids == 0 then return node end
	if depth >= MAX_DEPTH or count >= MAX_NODES then
		node.m = #kids
		truncated = truncated or count >= MAX_NODES
		return node
	end
	local list, agg, same, hidden = {}, {}, {}, 0
	for _, ch in kids do
		if IGNORE[ch.ClassName] then continue end
		if count >= MAX_NODES or #list >= MAX_KIDS then
			hidden += 1
			truncated = truncated or count >= MAX_NODES
			continue
		end
		local ok, sub = pcall(walk, ch, path .. "." .. ch.Name, depth + 1)
		if not ok or not sub then continue end
		if isNoise(ch) and not sub.a and not sub.t and not sub.k and not sub.v then
			agg[ch.ClassName] = (agg[ch.ClassName] or 0) + 1
			continue
		end
		-- Frères identiques (ex. 200 « Coin » taggés) : on en montre quelques-uns, le reste est compté.
		local sig = ch.ClassName .. "|" .. ch.Name .. "|" .. table.concat(sub.t or {}, ",")
		same[sig] = (same[sig] or 0) + 1
		if same[sig] > MAX_SAME then
			local key = ch.ClassName .. " « " .. ch.Name .. " »"
			agg[key] = (agg[key] or 0) + 1
			continue
		end
		count += 1
		table.insert(list, sub)
	end
	if #list > 0 then node.k = list end
	if next(agg) then node.x = agg end
	if hidden > 0 then node.m = hidden end
	return node
end

local out = {}
for _, name in SERVICES do
	local ok, svc = pcall(function() return game:GetService(name) end)
	if ok and svc then
		local node = walk(svc, svc.Name, 0)
		if node.k or node.x or node.m or node.a or node.t then
			node.n = name
			table.insert(out, node)
		end
	end
end
-- Nombre exact d'instances par tag (y compris celles résumées ci-dessus).
local tagCounts = {}
for _, tag in CollectionService:GetAllTags() do
	local n = #CollectionService:GetTagged(tag)
	if n > 0 then tagCounts[tag] = n end
end
return HttpService:JSONEncode({ place = game.Name, placeId = game.PlaceId, truncated = truncated, tags = tagCounts, services = out })
`;
}

/** « 2026-12-01 18:42 » (heure locale). */
function stamp(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Extrait le JSON renvoyé (le MCP peut entourer la valeur de texte). */
function parseResult(text) {
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a === -1 || b <= a) throw new Error(`Réponse de Studio illisible : ${text.slice(0, 200)}`);
  return JSON.parse(text.slice(a, b + 1));
}

/**
 * Choisit le Studio du jeu : même placeId que le projet, sinon le seul Studio ouvert en édition.
 * Plusieurs Studio sans placeId connu : on refuse plutôt que de capturer le mauvais jeu.
 */
function pickStudio(list, placeId) {
  const edit = list.filter((s) => /edit/i.test(s.mode || ""));
  if (placeId) {
    const m = list.find((s) => String(s.placeId) === String(placeId));
    if (m) return /edit/i.test(m.mode || "") ? { studio: m } : { reason: "Studio est en test : la capture sera faite après." };
  }
  if (edit.length === 1) return { studio: edit[0] };
  if (!list.length) return { reason: "Roblox Studio n'est pas ouvert (ou son serveur MCP n'est pas activé)." };
  if (!edit.length) return { reason: "Studio est en test : la capture sera faite après." };
  return { reason: "Plusieurs Roblox Studio sont ouverts : renseigne le placeId du jeu (onglet Mon jeu) pour choisir le bon." };
}

/**
 * Capture l'Explorer. skipPaths : chemins Studio synchronisés par Rojo (non détaillés).
 * Retourne { capture } ou { reason } (Studio absent, en test, ambigu) — ne lève pas d'erreur pour ces cas.
 */
async function capture({ skipPaths = [], placeId = null, limits } = {}) {
  let list;
  try {
    list = await playwatch.studios();
  } catch {
    return { reason: "Roblox Studio n'est pas joignable (Studio fermé ou serveur MCP désactivé)." };
  }
  const { studio, reason } = pickStudio(list, placeId);
  if (!studio) return { reason };
  const text = await playwatch.runLuau(exporterSource(skipPaths, limits), studio.id, 30000);
  const data = parseResult(text);
  return { capture: { ...data, studio: studio.name, capturedAt: stamp(new Date()) } };
}

module.exports = { capture, exporterSource, pickStudio, parseResult, SERVICES };
