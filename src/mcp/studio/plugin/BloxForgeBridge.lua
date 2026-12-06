--!nocheck
--[[
	BloxForge Bridge — plugin Roblox Studio.

	Ce plugin est installé par BloxForge dans le dossier des plugins locaux de Studio
	(%LOCALAPPDATA%\Roblox\Plugins sur Windows). Il interroge le pont local de BloxForge
	(127.0.0.1) et exécute les commandes Luau qu'il reçoit DANS le contexte du plugin :
	accès complet au DataModel, à Selection, ChangeHistoryService, LogService,
	PluginGuiService (donc aux fenêtres des autres plugins) et à l'objet `plugin`.

	Le plugin ne se connecte à rien d'autre que 127.0.0.1 : aucun accès réseau sortant.
	Il fonctionne aussi quand BloxForge est fermé (il attend simplement, sans erreur).
]]

local HttpService = game:GetService("HttpService")
local CollectionService = game:GetService("CollectionService")
local Selection = game:GetService("Selection")
local ChangeHistoryService = game:GetService("ChangeHistoryService")
local RunService = game:GetService("RunService")
local LogService = game:GetService("LogService")
local PluginGuiService = game:GetService("PluginGuiService")
local InsertService = game:GetService("InsertService")

local VERSION = "1.1.0"
local SERVICE = "bloxforge-studio-bridge"
local PORTS = { 34872, 34873, 34874, 34875, 34876 }
local POLL_DELAY = 0.2

local STUDIO_ID = HttpService:GenerateGUID(false)
local port = nil

--[[ ------------------------------ sérialisation ------------------------------ ]]

local function serialize(value, depth, seen)
	local kind = typeof(value)
	if kind == "nil" then
		return nil
	end
	if kind == "string" then
		if #value > 40000 then
			return string.sub(value, 1, 40000) .. "…"
		end
		return value
	end
	if kind == "number" then
		if value ~= value or value == math.huge or value == -math.huge then
			return tostring(value)
		end
		if value == math.floor(value) and math.abs(value) < 1e15 then
			return value
		end
		return math.floor(value * 1000 + 0.5) / 1000
	end
	if kind == "boolean" then
		return value
	end
	if kind == "Instance" then
		return value:GetFullName()
	end
	if kind == "EnumItem" then
		return tostring(value)
	end
	if kind == "Color3" then
		return "#" .. value:ToHex()
	end
	if kind == "Vector3" then
		return string.format("Vector3(%g, %g, %g)", value.X, value.Y, value.Z)
	end
	if kind == "Vector2" then
		return string.format("Vector2(%g, %g)", value.X, value.Y)
	end
	if kind == "CFrame" or kind == "UDim2" or kind == "UDim" or kind == "NumberRange" or kind == "Rect"
		or kind == "BrickColor" or kind == "Ray" or kind == "Region3" or kind == "TweenInfo"
		or kind == "NumberSequence" or kind == "ColorSequence" or kind == "PhysicalProperties" then
		return tostring(value)
	end
	if kind == "table" then
		depth = depth or 0
		if depth > 6 then
			return "…"
		end
		seen = seen or {}
		if seen[value] then
			return "<cycle>"
		end
		seen[value] = true
		local out = {}
		local count = #value
		if count > 0 then
			for i = 1, math.min(count, 500) do
				out[i] = serialize(value[i], depth + 1, seen)
			end
			if count > 500 then
				out[#out + 1] = "…"
			end
		else
			local n = 0
			for key, item in pairs(value) do
				n += 1
				if n > 500 then
					break
				end
				out[type(key) == "string" and key or tostring(key)] = serialize(item, depth + 1, seen)
			end
		end
		seen[value] = nil
		return out
	end
	return tostring(value)
end

--[[ ------------------------------ aides Luau ------------------------------ ]]

--- Retrouve une instance par son chemin complet (« Workspace.Map.Spawn »).
local function resolve(path)
	if path == nil or path == "" or path == "game" then
		return game
	end
	if type(path) ~= "string" then
		error("Chemin invalide : " .. tostring(path))
	end
	local rest = string.gsub(path, "^game%.?", "")
	local node = game
	for part in string.gmatch(rest, "[^%.]+") do
		local child = node:FindFirstChild(part)
		if not child then
			error("Instance introuvable : " .. path .. " (bloqué sur « " .. node:GetFullName() .. " »)")
		end
		node = child
	end
	return node
end

local VALUE_TYPES = {
	Vector3 = true,
	Vector2 = true,
	CFrame = true,
	Color3 = true,
	UDim = true,
	UDim2 = true,
	NumberRange = true,
	NumberSequence = true,
	ColorSequence = true,
	Rect = true,
	BrickColor = true,
}

--- Convertit une valeur JSON en valeur Roblox (Vector3(1,2,3), #ff8800, instance, enum…).
local function decode(value)
	if type(value) == "table" then
		if type(value.instance) == "string" then
			return resolve(value.instance)
		end
		if type(value.enum) == "string" then
			local class, item = string.match(value.enum, "^([%w_]+)%.([%w_]+)$")
			if not class or not item then
				error("Enum invalide : " .. tostring(value.enum))
			end
			local ok, enumItem = pcall(function()
				return Enum[class][item]
			end)
			if not ok or not enumItem then
				error("Enum inconnu : " .. tostring(value.enum))
			end
			return enumItem
		end
		if type(value.color) == "string" then
			return Color3.fromHex(value.color)
		end
		if type(value.path) == "string" then
			return resolve(value.path)
		end
		return value
	end
	if type(value) == "string" then
		if string.match(value, "^#%x%x%x%x%x%x$") then
			return Color3.fromHex(value)
		end
		local head = string.match(value, "^(%u[%w]+)%(")
		if head and VALUE_TYPES[head] and string.match(value, "^[%w_%.,%s%-%(%):#]+$") then
			local chunk = loadstring("return " .. value)
			if chunk then
				local ok, parsed = pcall(chunk)
				if ok then
					return parsed
				end
			end
		end
	end
	return value
end

--- Un nombre sur une propriété *Id devient « rbxassetid://123 ».
local function coerce(name, value)
	if type(value) == "number" and string.sub(name, -2) == "Id" then
		return "rbxassetid://" .. tostring(math.floor(value))
	end
	return decode(value)
end

local function attrs(inst)
	local ok, list = pcall(function()
		return inst:GetAttributes()
	end)
	if not ok or not list then
		return {}
	end
	local out = {}
	for key, value in pairs(list) do
		out[key] = serialize(value)
	end
	return out
end

local PROPERTY_SETS = {
	{ "BasePart", { "Position", "Size", "CFrame", "Anchored", "CanCollide", "CanQuery", "Transparency", "Color", "Material", "Orientation", "BrickColor" } },
	{ "Model", { "PrimaryPart", "WorldPivot", "Scale" } },
	{ "LuaSourceContainer", { "Enabled", "RunContext" } },
	{ "GuiObject", { "Visible", "Size", "Position", "AnchorPoint", "BackgroundColor3", "BackgroundTransparency", "ZIndex" } },
	{ "TextLabel", { "Text", "TextColor3", "TextSize", "Font" } },
	{ "TextButton", { "Text", "TextColor3", "TextSize", "AutoButtonColor" } },
	{ "TextBox", { "Text", "PlaceholderText", "TextEditable" } },
	{ "Light", { "Brightness", "Color", "Range", "Enabled", "Shadows" } },
	{ "Sound", { "SoundId", "Volume", "Looped", "PlaybackSpeed" } },
	{ "ParticleEmitter", { "Enabled", "Rate", "Lifetime", "Texture", "Color" } },
	{ "ValueBase", { "Value" } },
	{ "Attachment", { "Position", "Orientation", "Visible" } },
}

--- Propriétés lisibles d'une instance (précisées, ou sélection selon la classe).
local function props(inst, names)
	local out = {}
	if type(names) == "table" and #names > 0 then
		for _, name in ipairs(names) do
			local ok, value = pcall(function()
				return inst[name]
			end)
			out[name] = ok and serialize(value) or "<indisponible>"
		end
		return out
	end
	local wanted = { "Name", "ClassName", "Parent", "Archivable" }
	for _, group in ipairs(PROPERTY_SETS) do
		if inst:IsA(group[1]) then
			for _, name in ipairs(group[2]) do
				wanted[#wanted + 1] = name
			end
		end
	end
	for _, name in ipairs(wanted) do
		local ok, value = pcall(function()
			return inst[name]
		end)
		if ok then
			local encoded = serialize(value)
			out[name] = encoded == nil and "nil" or encoded
		end
	end
	return out
end

--- Écrit des propriétés dans une instance, sans interrompre au premier refus.
local function setProps(inst, map)
	local set, errors = {}, {}
	if type(map) ~= "table" then
		return { set = set, errors = { "properties doit être un objet" } }
	end
	local keys = {}
	for key in pairs(map) do
		keys[#keys + 1] = key
	end
	table.sort(keys)
	for _, name in ipairs(keys) do
		local ok, err = pcall(function()
			inst[name] = coerce(name, map[name])
		end)
		if ok then
			set[#set + 1] = name
		else
			errors[#errors + 1] = name .. " : " .. tostring(err)
		end
	end
	return { set = set, errors = errors }
end

--- Une modification = une seule étape « Annuler » dans Studio.
local function withRecording(name, fn)
	local recording = nil
	local okStart, started = pcall(function()
		return ChangeHistoryService:TryBeginRecording(name)
	end)
	if okStart then
		recording = started
	end
	local ok, err = pcall(fn)
	if recording ~= nil then
		pcall(function()
			ChangeHistoryService:FinishRecording(recording, ok and Enum.FinishRecordingOperation.Commit or Enum.FinishRecordingOperation.Cancel)
		end)
	elseif ok then
		pcall(function()
			ChangeHistoryService:SetWaypoint(name)
		end)
	end
	if not ok then
		error(err, 0)
	end
end

--- Arborescence compacte avec chemins complets.
local function tree(root, options)
	options = options or {}
	local maxDepth = math.max(0, math.min(math.floor(tonumber(options.depth) or 3), 10))
	local maxKids = math.max(1, math.min(math.floor(tonumber(options.kids) or 60), 300))
	local limit = 3000
	local count = 0

	local function walk(inst, depth)
		count += 1
		local node = { name = inst.Name, class = inst.ClassName, path = inst:GetFullName() }
		local tags = CollectionService:GetTags(inst)
		if #tags > 0 then
			node.tags = tags
		end
		local list = attrs(inst)
		if next(list) then
			node.attributes = list
		end
		if inst:IsA("ValueBase") then
			local ok, value = pcall(function()
				return inst.Value
			end)
			if ok then
				node.value = serialize(value)
			end
		end
		local kids = inst:GetChildren()
		if #kids == 0 then
			return node
		end
		if depth >= maxDepth or count >= limit then
			node.childCount = #kids
			return node
		end
		local out = {}
		for index, child in ipairs(kids) do
			if index > maxKids or count >= limit then
				node.more = #kids - (index - 1)
				break
			end
			out[#out + 1] = walk(child, depth + 1)
		end
		if #out > 0 then
			node.children = out
		end
		return node
	end

	return walk(root, 0)
end

--[[ ------------------------------ effets (SFX / VFX) et commandes plugins ------------------------------ ]]

--- Commandes que les agents (et les plugins) déclenchent dans Studio : vfx.play, sound.play, plugin.control.
--- Chaque commande reçoit une table d'arguments (ARGS) et renvoie une table sérialisable.
local COMMANDS = {}
local PRESETS = {}

local VFX_TEXTURES = {
	sparkles = "rbxasset://textures/particles/sparkles_main.dds",
	smoke = "rbxasset://textures/particles/smoke_main.dds",
	fire = "rbxasset://textures/particles/fire_main.dds",
}
local DEFAULT_COLORS = { "#ffd25e", "#ffb02e" }

local function clampNum(value, fallback, minimum, maximum)
	local n = tonumber(value)
	if not n then
		n = fallback
	end
	return math.max(minimum, math.min(maximum, n))
end

local function colorsOf(list)
	local colors = {}
	if type(list) == "string" then
		list = { list }
	end
	if type(list) == "table" then
		for _, value in ipairs(list) do
			if type(value) == "string" and string.match(value, "^#%x%x%x%x%x%x$") then
				colors[#colors + 1] = Color3.fromHex(value)
			end
		end
	end
	if #colors == 0 then
		for _, value in ipairs(DEFAULT_COLORS) do
			colors[#colors + 1] = Color3.fromHex(value)
		end
	end
	return colors
end

--- Point d'ancrage de l'effet : attachement sur une pièce, ou pièce invisible au centre d'un modèle.
local function fxAnchor(target, duration)
	if target:IsA("Attachment") then
		return target
	end
	if target:IsA("BasePart") then
		local attachment = Instance.new("Attachment")
		attachment.Name = "BloxForgeFX"
		attachment.Parent = target
		task.delay(duration + 1, function()
			if attachment.Parent then
				attachment:Destroy()
			end
		end)
		return attachment
	end
	local center, size = Vector3.new(0, 0, 0), Vector3.new(1, 1, 1)
	local okBox, boxCFrame, boxSize = pcall(function()
		return target:GetBoundingBox()
	end)
	if okBox and boxCFrame then
		center, size = boxCFrame.Position, boxSize
	else
		pcall(function()
			center = target:GetPivot().Position
		end)
	end
	local anchor = Instance.new("Part")
	anchor.Name = "BloxForgeFX"
	anchor.Anchored = true
	anchor.CanCollide = false
	anchor.CanQuery = false
	anchor.CanTouch = false
	anchor.Transparency = 1
	anchor.Size = Vector3.new(0.1, 0.1, 0.1)
	anchor.CFrame = CFrame.new(center + Vector3.new(0, math.min(size.Y * 0.5, 4), 0))
	local parent = (target:IsA("Model") or target:IsA("Folder")) and target or workspace
	anchor.Parent = parent
	task.delay(duration + 1, function()
		if anchor.Parent then
			anchor:Destroy()
		end
	end)
	return anchor
end

local function colorSequence(colors)
	if #colors == 1 then
		return ColorSequence.new(colors[1])
	end
	local points = {}
	for index, color in ipairs(colors) do
		points[#points + 1] = ColorSequenceKeypoint.new((index - 1) / (#colors - 1), color)
	end
	return ColorSequence.new(points)
end

local function makeEmitter(parent, texture, colors, options)
	options = options or {}
	local lifetime = clampNum(options.lifetime, 0.5, 0.05, 8)
	local speed = clampNum(options.speed, 8, 0, 250)
	local emitter = Instance.new("ParticleEmitter")
	emitter.Name = "BloxForgeFX"
	emitter.Texture = VFX_TEXTURES[texture] or VFX_TEXTURES.sparkles
	emitter.Color = colorSequence(colors)
	emitter.LightEmission = clampNum(options.lightEmission, 0.8, 0, 1)
	emitter.LightInfluence = 0
	emitter.Rate = 0
	emitter.Speed = NumberRange.new(speed, speed * 1.6)
	emitter.Lifetime = NumberRange.new(lifetime, lifetime * 1.3)
	emitter.SpreadAngle = Vector2.new(180, 180)
	emitter.Rotation = NumberRange.new(0, 360)
	emitter.RotSpeed = NumberRange.new(-120, 120)
	emitter.Acceleration = Vector3.new(0, clampNum(options.gravity, 0, -100, 100), 0)
	emitter.Size = NumberSequence.new({
		NumberSequenceKeypoint.new(0, clampNum(options.size, 0.4, 0.05, 8)),
		NumberSequenceKeypoint.new(1, 0),
	})
	emitter.Transparency = NumberSequence.new({
		NumberSequenceKeypoint.new(0, 0),
		NumberSequenceKeypoint.new(0.7, 0.2),
		NumberSequenceKeypoint.new(1, 1),
	})
	emitter.Parent = parent
	return emitter
end

local function makeLight(parent, color, brightness, range, duration)
	local light = Instance.new("PointLight")
	light.Color = color
	light.Brightness = clampNum(brightness, 2, 0, 20)
	light.Range = clampNum(range, 8, 0, 80)
	light.Shadows = false
	light.Parent = parent
	task.delay(clampNum(duration, 0.2, 0.05, 4), function()
		if light.Parent then
			light:Destroy()
		end
	end)
end

--- Presets : mêmes noms que dans fx.js (sparkle, burst, shockwave, smoke, aura, heal).
PRESETS.sparkle = function(anchor, colors, intensity, lifetime)
	local emitter = makeEmitter(anchor, "sparkles", colors, {
		speed = 8 + 10 * intensity,
		lifetime = math.min(lifetime, 0.7),
		size = 0.35 + 0.4 * intensity,
		lightEmission = 1,
	})
	local count = math.floor(20 + 50 * intensity)
	emitter:Emit(count)
	return { emitted = count }
end

PRESETS.burst = function(anchor, colors, intensity, lifetime)
	local fire = makeEmitter(anchor, "fire", colors, {
		speed = 14 + 16 * intensity,
		lifetime = math.min(lifetime, 0.8),
		size = 0.9 + 1.1 * intensity,
		lightEmission = 1,
		gravity = 10,
	})
	local smoke = makeEmitter(anchor, "smoke", { Color3.fromRGB(70, 68, 66) }, {
		speed = 5 + 6 * intensity,
		lifetime = lifetime * 1.4,
		size = 1.4 + 1.4 * intensity,
		lightEmission = 0,
		gravity = -4,
	})
	local cores = math.floor(35 + 55 * intensity)
	local puffs = math.floor(10 + 18 * intensity)
	fire:Emit(cores)
	smoke:Emit(puffs)
	makeLight(anchor, colors[1], 2 + 4 * intensity, 8 + 8 * intensity, 0.25)
	return { emitted = cores + puffs }
end

PRESETS.shockwave = function(anchor, colors, intensity, lifetime)
	local ring = makeEmitter(anchor, "smoke", colors, {
		speed = 30 + 30 * intensity,
		lifetime = math.min(lifetime, 0.35),
		size = 0.6 + 0.6 * intensity,
		lightEmission = 0.4,
	})
	ring.SpreadAngle = Vector2.new(0, 360)
	local count = math.floor(24 + 30 * intensity)
	ring:Emit(count)
	makeLight(anchor, colors[1], 1.5 + 2 * intensity, 10, 0.15)
	return { emitted = count }
end

PRESETS.smoke = function(anchor, colors, intensity, lifetime)
	local smoke = makeEmitter(anchor, "smoke", { colors[1]:Lerp(Color3.fromRGB(60, 60, 60), 0.6) }, {
		speed = 2 + 3 * intensity,
		lifetime = lifetime,
		size = 1.5 + 1.5 * intensity,
		lightEmission = 0,
		gravity = -2,
	})
	local count = math.floor(10 + 20 * intensity)
	smoke:Emit(count)
	return { emitted = count }
end

PRESETS.aura = function(anchor, colors, intensity, lifetime)
	local emitter = makeEmitter(anchor, "sparkles", colors, {
		speed = 1 + 2 * intensity,
		lifetime = 1 + lifetime * 0.25,
		size = 0.3 + 0.3 * intensity,
		lightEmission = 1,
		gravity = -3,
	})
	emitter.SpreadAngle = Vector2.new(20, 360)
	emitter.Rate = 12 + 30 * intensity
	makeLight(anchor, colors[1], 1 + 2 * intensity, 6 + 6 * intensity, lifetime)
	return { looping = true, rate = emitter.Rate }
end

PRESETS.heal = function(anchor, colors, intensity, lifetime)
	local green = { Color3.fromRGB(120, 255, 170) }
	local emitter = makeEmitter(anchor, "sparkles", green, {
		speed = 3 + 4 * intensity,
		lifetime = math.min(lifetime, 1),
		size = 0.35,
		lightEmission = 1,
		gravity = -8,
	})
	local count = math.floor(18 + 24 * intensity)
	emitter:Emit(count)
	makeLight(anchor, green[1], 1 + intensity, 6, lifetime)
	return { emitted = count }
end

--- VFX au même endroit que son SFX (sound_id), pour que l'image et le son tombent ensemble.
COMMANDS["vfx.play"] = function(args)
	local target = resolve(args.target or args.at or "workspace")
	local presetName = string.lower(tostring(args.preset or "sparkle"))
	local preset = PRESETS[presetName] or PRESETS.sparkle
	local intensity = clampNum(args.intensity, 0.5, 0, 1)
	local lifetime = clampNum(args.lifetime, presetName == "aura" and 4 or 0.6, 0.05, 10)
	local colors = colorsOf(args.colors)
	local anchor = fxAnchor(target, lifetime)
	local info = preset(anchor, colors, intensity, lifetime) or {}
	local soundId = tonumber(args.sound_id)
	if soundId then
		local sound = Instance.new("Sound")
		sound.Name = tostring(args.sound or "BloxForgeSFX")
		sound.SoundId = "rbxassetid://" .. tostring(math.floor(soundId))
		sound.Volume = clampNum(args.volume, 0.5, 0, 1)
		sound.PlaybackSpeed = clampNum(args.pitch, 1, 0.5, 2)
		sound.Parent = anchor
		sound:Play()
		info.sound = sound:GetFullName()
	end
	info.target = target:GetFullName()
	info.preset = presetName
	info.intensity = intensity
	info.lifetime = lifetime
	info.anchor = anchor:GetFullName()
	info.colors = args.colors
	return info
end

--- Joue un son (ID Roblox) sur un objet ou dans SoundService.
COMMANDS["sound.play"] = function(args)
	local id = tonumber(args.sound_id or args.id)
	if not id then
		error("sound.play : indique sound_id (ID Roblox du son, un nombre). Envoie d'abord le fichier sur Roblox et note son ID dans assets/manifest.json.")
	end
	local parent = args.target and resolve(args.target) or game:GetService("SoundService")
	local sound = Instance.new("Sound")
	sound.Name = tostring(args.name or "BloxForgeSFX")
	sound.SoundId = "rbxassetid://" .. tostring(math.floor(id))
	sound.Volume = clampNum(args.volume, 0.5, 0, 1)
	sound.PlaybackSpeed = clampNum(args.pitch, 1, 0.5, 2)
	sound.Looped = args.loop == true
	sound.Parent = parent
	sound:Play()
	local destroyAfter = clampNum(args.destroy_after, sound.Looped and 0 or 8, 0, 120)
	if destroyAfter > 0 then
		task.delay(destroyAfter, function()
			if sound.Parent then
				sound:Destroy()
			end
		end)
	end
	return { path = sound:GetFullName(), volume = sound.Volume, looped = sound.Looped, speed = sound.PlaybackSpeed }
end

local function findPluginWindow(title)
	local needle = string.lower(tostring(title or ""))
	if needle == "" then
		return nil, nil
	end
	for _, window in ipairs(PluginGuiService:GetChildren()) do
		local okTitle, label = pcall(function()
			return window.Title
		end)
		label = (okTitle and label ~= "" and label) or window.Name
		if string.find(string.lower(label), needle, 1, true) then
			return window, label
		end
	end
	return nil, nil
end

--- Pilote la fenêtre d'un plugin installé : lister, ouvrir, fermer, remplir ses champs.
--- Les clics ne sont pas simulables par Roblox : on modifie les propriétés (Text, Visible, Enabled…).
COMMANDS["plugin.control"] = function(args)
	local action = string.lower(tostring(args.action or "list"))
	if action == "list" then
		local out = {}
		for _, window in ipairs(PluginGuiService:GetChildren()) do
			local okTitle, title = pcall(function()
				return window.Title
			end)
			local okEnabled, enabled = pcall(function()
				return window.Enabled
			end)
			out[#out + 1] = {
				title = (okTitle and title ~= "" and title) or window.Name,
				window = window.Name,
				class = window.ClassName,
				enabled = (okEnabled and enabled) or false,
			}
		end
		return { count = #out, windows = out }
	end
	local window, label = findPluginWindow(args.title)
	if not window then
		error("Plugin introuvable : " .. tostring(args.title) .. ". Utilise l'action list pour voir les fenêtres installées.")
	end
	if action == "open" then
		window.Enabled = true
	elseif action == "close" then
		window.Enabled = false
	elseif action == "toggle" then
		window.Enabled = not window.Enabled
	elseif action == "set" or action == "fill" then
		local changed, errors = {}, {}
		for relPath, props in pairs(args.properties or {}) do
			local node = window
			if relPath ~= "" and relPath ~= "." then
				for part in string.gmatch(relPath, "[^/]+") do
					node = node and node:FindFirstChild(part)
				end
			end
			if node then
				local result = setProps(node, props)
				for _, key in ipairs(result.set) do
					changed[#changed + 1] = relPath .. " : " .. key
				end
				for _, err in ipairs(result.errors) do
					errors[#errors + 1] = relPath .. " : " .. err
				end
			else
				errors[#errors + 1] = relPath .. " : chemin introuvable dans la fenêtre"
			end
		end
		local okEnabled, enabled = pcall(function()
			return window.Enabled
		end)
		return { title = label, enabled = (okEnabled and enabled) or false, changed = changed, errors = errors }
	else
		error("plugin.control : action inconnue (« " .. action .. " »). Utilise open, close, toggle, set ou list.")
	end
	return { title = label, enabled = window.Enabled }
end

--- Un autre plugin peut nous passer une commande (opt-in) : _G.BloxForgeCommand("vfx.play", { ... }).
_G.BloxForgeCommand = function(name, args)
	local handler = COMMANDS[tostring(name)]
	if not handler then
		return nil, "commande inconnue : " .. tostring(name)
	end
	local ok, result = pcall(handler, args or {})
	if not ok then
		return nil, tostring(result)
	end
	return result
end

--[[ ------------------------------ pont HTTP ------------------------------ ]]

local function request(method, targetPort, path, body)
	local options = {
		Url = string.format("http://127.0.0.1:%d%s", targetPort, path),
		Method = method,
		Headers = { ["x-bf-bridge"] = "1" },
	}
	if body ~= nil then
		options.Headers["Content-Type"] = "application/json"
		local okEncode, encoded = pcall(function()
			return HttpService:JSONEncode(body)
		end)
		if not okEncode then
			return nil
		end
		options.Body = encoded
	end
	local ok, response = pcall(function()
		return HttpService:RequestAsync(options)
	end)
	if not ok or type(response) ~= "table" or not response.Success then
		return nil
	end
	local decoded
	local okDecode = pcall(function()
		decoded = HttpService:JSONDecode(response.Body)
	end)
	if not okDecode then
		return nil
	end
	return decoded
end

local function studioInfo()
	local mode = "edit"
	local okRunning, running = pcall(function()
		return RunService:IsRunning()
	end)
	if okRunning and running then
		mode = "play"
	end
	return {
		id = STUDIO_ID,
		name = game.Name,
		placeId = game.PlaceId,
		gameId = game.GameId,
		mode = mode,
		version = VERSION,
	}
end

local function connect()
	local candidates = {}
	local okSetting, saved = pcall(function()
		return plugin:GetSetting("BloxForgeBridgePort")
	end)
	if okSetting and type(saved) == "number" then
		candidates[#candidates + 1] = saved
	end
	for _, candidate in ipairs(PORTS) do
		local known = false
		for _, existing in ipairs(candidates) do
			if existing == candidate then
				known = true
			end
		end
		if not known then
			candidates[#candidates + 1] = candidate
		end
	end
	for _, candidate in ipairs(candidates) do
		local health = request("GET", candidate, "/health")
		if type(health) == "table" and health.service == SERVICE then
			port = candidate
			pcall(function()
				plugin:SetSetting("BloxForgeBridgePort", candidate)
			end)
			return candidate
		end
	end
	port = nil
	return nil
end

--[[ ------------------------------ exécution ------------------------------ ]]

local HELPERS = {
	version = VERSION,
	resolve = resolve,
	ser = serialize,
	decode = decode,
	coerce = coerce,
	props = props,
	setProps = setProps,
	attrs = attrs,
	tree = tree,
	record = withRecording,
	c = CollectionService,
	selection = Selection,
	history = ChangeHistoryService,
	run = RunService,
	logs = LogService,
	gui = PluginGuiService,
	insert = InsertService,
}

HELPERS.commands = COMMANDS
HELPERS.vfx = PRESETS

BF = HELPERS
ARGS = {}

local function process(command)
	if command.op ~= "luau" then
		return { ok = false, error = "Opération inconnue : " .. tostring(command.op) }
	end
	local code = command.code or ""
	if type(code) ~= "string" or code == "" then
		return { ok = false, error = "Code Luau vide." }
	end
	local compile = loadstring or load
	if not compile then
		return { ok = false, error = "loadstring est indisponible dans ce Studio : impossible d'exécuter du Luau." }
	end
	local chunk, compileError = compile(code, "=bloxforge")
	if not chunk then
		return { ok = false, error = "Erreur de compilation Luau : " .. tostring(compileError) }
	end

	ARGS = type(command.args) == "table" and command.args or {}

	local before = 0
	local okHistory, history = pcall(function()
		return LogService:GetLogHistory()
	end)
	if okHistory and history then
		before = #history
	end

	local ok, value = pcall(chunk, ARGS)

	local logs = {}
	local okAfter, after = pcall(function()
		return LogService:GetLogHistory()
	end)
	if okAfter and after then
		for i = before + 1, math.min(#after, before + 200) do
			local entry = after[i]
			if entry and entry.message then
				logs[#logs + 1] = string.gsub(entry.message, "\n", " ")
			end
		end
	end

	if ok then
		local okEncode, encoded = pcall(serialize, value)
		if not okEncode then
			return { ok = false, error = "Résultat non sérialisable : " .. tostring(encoded), logs = logs }
		end
		return { ok = true, value = encoded, logs = logs }
	end
	return { ok = false, error = tostring(value), logs = logs }
end

local function respond(command, payload)
	local target = command.__port or port
	if not target then
		return
	end
	payload.id = command.id
	payload.studioId = STUDIO_ID
	request("POST", target, "/studio/result", payload)
end

-- Une seule exécution à la fois (les globales ARGS/BF sont partagées), mais le sondage continue
-- pendant qu'un chunk long s'exécute : un playtest de 30 s ne fait pas croire à Studio fermé.
local queue = {}

local function worker()
	while true do
		local command = table.remove(queue, 1)
		if command then
			local ok, result = pcall(process, command)
			if not ok then
				result = { ok = false, error = "Erreur interne du plugin : " .. tostring(result) }
			end
			pcall(respond, command, result)
		else
			task.wait(0.05)
		end
	end
end

local function poller()
	local failures = 0
	while true do
		if not port then
			connect()
		end
		if port then
			local data = request("POST", port, "/studio/poll", studioInfo())
			if type(data) == "table" and data.commands then
				failures = 0
				for _, command in ipairs(data.commands) do
					if #queue < 25 then
						command.__port = port
						queue[#queue + 1] = command
					else
						respond(command, { ok = false, error = "Trop de commandes en attente dans Studio." })
					end
				end
				task.wait(POLL_DELAY)
			else
				failures += 1
				port = nil
				task.wait(math.min(0.5 * failures, 3))
			end
		else
			failures += 1
			task.wait(math.min(0.5 * failures, 3))
		end
	end
end

--[[ ------------------------------ barre d'outils ------------------------------ ]]

local toolbar = plugin:CreateToolbar("BloxForge")
local button = toolbar:CreateButton(
	"Bridge",
	"BloxForge Bridge — connecte Studio au pont local (MCP Studio)",
	""
)

-- Petite fenêtre « BloxForge Bridge » : c'est le repère visuel du plugin. Elle s'ouvre toute
-- seule au premier lancement, puis le bouton Bridge de l'onglet Plugins l'affiche/masque.
-- (PluginToolbarButton n'a pas de propriété Tooltip modifiable : les infos passent par ici.)
local function makePanel()
	local ok, widget = pcall(function()
		return plugin:CreateDockWidgetPluginGui(
			"BloxForgeBridge",
			DockWidgetPluginGuiInfo.new(Enum.InitialDockState.Right, false, false, 300, 180, 260, 150)
		)
	end)
	if not ok or not widget then
		return nil
	end
	widget.Title = "BloxForge Bridge"

	local frame = Instance.new("Frame")
	frame.BackgroundColor3 = Color3.fromRGB(34, 36, 42)
	frame.BorderSizePixel = 0
	frame.Size = UDim2.fromScale(1, 1)
	frame.Parent = widget

	local status = Instance.new("TextLabel")
	status.BackgroundTransparency = 1
	status.Font = Enum.Font.Gotham
	status.Position = UDim2.fromOffset(8, 8)
	status.Size = UDim2.new(1, -16, 1, -56)
	status.TextSize = 14
	status.TextWrapped = true
	status.TextXAlignment = Enum.TextXAlignment.Left
	status.TextYAlignment = Enum.TextYAlignment.Top
	status.TextColor3 = Color3.fromRGB(230, 230, 235)
	status.Parent = frame

	local reconnect = Instance.new("TextButton")
	reconnect.BackgroundColor3 = Color3.fromRGB(58, 132, 255)
	reconnect.BorderSizePixel = 0
	reconnect.Font = Enum.Font.GothamBold
	reconnect.Position = UDim2.new(0, 8, 1, -40)
	reconnect.Size = UDim2.new(1, -16, 0, 32)
	reconnect.Text = "Reconnecter"
	reconnect.TextColor3 = Color3.new(1, 1, 1)
	reconnect.TextSize = 14
	reconnect.Parent = frame

	return { widget = widget, status = status, reconnect = reconnect }
end

local panel = makePanel()

-- Affiche l'état du pont dans la fenêtre, dans Output, et sur le bouton (actif = connecté).
local function report(connected)
	button:SetActive(connected ~= nil)
	if panel then
		if connected then
			panel.status.TextColor3 = Color3.fromRGB(126, 217, 158)
			panel.status.Text = "Connecté au pont BloxForge (port " .. tostring(connected) .. ").\n"
				.. "Studio répond aux agents : MCP bloxforge-studio."
		else
			panel.status.TextColor3 = Color3.fromRGB(255, 186, 120)
			panel.status.Text = "Hors ligne.\n\nLance BloxForge sur cet ordinateur, puis clique sur « Reconnecter » "
				.. "(ou sur le bouton Bridge de l'onglet Plugins)."
		end
	end
	if connected then
		print("[BloxForge] pont connecté sur le port " .. tostring(connected))
	else
		warn("[BloxForge] pont hors ligne : lance BloxForge, puis clique sur « Reconnecter »")
	end
end

local function refresh(reset)
	if reset then
		port = nil
	end
	if not port then
		connect()
	end
	report(port)
end

button.Click:Connect(function()
	refresh(true)
	if panel then
		panel.widget.Enabled = not panel.widget.Enabled
	end
end)

if panel then
	panel.reconnect.MouseButton1Click:Connect(function()
		refresh(true)
	end)
end

refresh(false)

-- Au premier lancement, on ouvre la fenêtre une fois : l'utilisateur voit tout de suite le plugin.
if panel then
	pcall(function()
		if not plugin:GetSetting("BloxForgeBridgeSeen") then
			panel.widget.Enabled = true
			plugin:SetSetting("BloxForgeBridgeSeen", true)
		end
	end)
end

task.spawn(worker)
task.spawn(poller)
