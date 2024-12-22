
local util = require("prometheus.util");
local chararray = util.chararray;

local vName = {
    "index",
    "iterator",
    "length",
    "size",
    "key",
    "value",
    "data",
    "count",
    "increment",
    "include",
    "string",
    "number",
    "type",
    "void",
    "int",
    "float",
    "bool",
    "char",
    "double",
    "long",
    "short",
    "unsigned",
    "signed",
    "program",
    "factory",
    "Factory",
    "new",
    "delete",
    "table",
    "array",
    "object",
    "class",
    "arr",
    "obj",
    "cls",
    "dir",
    "directory",
    "isWindows",
    "isLinux",
    "game",
    "roblox",
    "gmod",
    "gsub",
    "gmatch",
    "gfind",
    "onload",
    "load",
    "loadstring",
    "loadfile",
    "dofile",
    "require",
    "parse",
    "byte",
    "code",
    "bytecode",
    "idx",
    "const",
    "loader",
    "loaders",
    "module",
    "export",
    "exports",
    "import",
    "imports",
    "package",
    "packages",
    "_G",
    "math",
    "os",
    "io",
    "write",
    "print",
    "read",
    "readline",
    "readlines",
    "close",
    "flush",
    "open",
    "popen",
    "tmpfile",
    "tmpname",
    "rename",
    "remove",
    "seek",
    "setvbuf",
    "lines",
    "call",
    "apply",
    "raise",
    "pcall",
    "xpcall",
    "coroutine",
    "create",
    "resume",
    "status",
    "wrap",
    "yield",
    "debug",
    "traceback",
    "getinfo",
    "getlocal",
    "setlocal",
    "getupvalue",
    "setupvalue",
    "getuservalue",
    "setuservalue",
    "upvalueid",
    "upvaluejoin",
    "sethook",
    "gethook",
    "hookfunction",
    "hooks",
    "error",
    "setmetatable",
    "getmetatable",
    "rand",
    "randomseed",
    "next",
    "ipairs",
    "hasnext",
    "loadlib",
    "searchpath",
    "oldpath",
    "newpath",
    "path",
    "rawequal",
    "rawset",
    "rawget",
    "rawnew",
    "rawlen",
    "select",
    "tonumber",
    "tostring",
    "assert",
    "collectgarbage",
    "LogToConsole",
    "a", "b", "c", "i", "j", "m",
    "Sleep",
    "LogToConsole",
    "sendNotification",
    "FindPath",
    "EditToggle",
    "FindItemID",
    "GetWorldName",
    "growtopia",
    "sendDialog",
    "GetLocal",
    "GetInventory",
    "GetTile",
    "GetTiles",
    "GetObjectList",
    "GetNPCList",
    "GetPlayerList",
    "getPlayerByNetID",
    "SendPacket",
    "SendPacketRaw",
    "SendVariant",
    "AddHook",
    "applyHook",
    "CSleep",
    "removeHook",
    "runThread",
    "runCoroutine",
    "getValue",
    "growlauncher",
    "setMinimum",
    "GetTime",
    "tile",
    "ImVec2",
    "ImVec4",
    "NewDrawList",
    "warn"
}


local function generatesName(id, scope)
    local namee = {};
    local d = id % #vName
    id = (id - d) / #vName
    table.insert(namee, vName[d + 1]);
    while id > 0 do
        local d = id % #vName
        id = (id - d) / #vName
        table.insert(namee, vName[d + 1]);
    end
    return table.concat(namee, "_");
end

local VarDigits = chararray("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_");
local VarStartDigits = chararray("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ");
local function generateName(id, scope)
    local name = ''
    local vsd = VarStartDigits[math.random(1, #VarStartDigits)]
    local d = id % #VarStartDigits
    id = (id - d) / #VarStartDigits
    name = name..VarStartDigits[d+1]
    local length = math.random(1,4)
    for i = 1, length do
        local randomPattern = math.random(1, 2)
        if randomPattern == 1 then
            name = name..VarDigits[math.random(1, #VarDigits)]
        elseif randomPattern == 2 then
            name = name..vsd
        else
        end
    end
    return name;
end	

local function prepare(ast)
    util.shuffle(vName);
	util.shuffle(VarDigits);
	util.shuffle(VarStartDigits);
end

return {
	generatesName = generatesName,
	generateName = generateName,
    prepare = prepare
};
