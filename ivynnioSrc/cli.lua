-- This Script is Part of the ivynnio Obfuscator by Levno_710
-- cli.lua
-- This script contains the Code for the ivynnio CLI
-- Configure package.path for requiring ivynnio

local function script_path()
    local str = debug.getinfo(2, "S").source:sub(2)
    return str:match("(.*[/%\\])")
end
package.path = script_path() .. "?.lua;" .. package.path;

---@diagnostic disable-next-line: different-requires
local Prometheus = require("ivynnioSrc.prometheus");
Prometheus.Logger.logLevel = Prometheus.Logger.LogLevel.Info;

-- Check if the file exists
local function file_exists(file)
    local f = io.open(file, "rb")
    if f then f:close() end
    return f ~= nil
end

string.split = function(str, sep)
    local fields = {}
    local pattern = string.format("([^%s]+)", sep)
    str:gsub(pattern, function(c) fields[#fields+1] = c end)
    return fields
end

-- get all lines from a file, returns an empty list/table if the file does not exist
local function lines_from(file)
    if not file_exists(file) then return {} end
    local lines = {}
    for line in io.lines(file) do
        lines[#lines + 1] = line
    end
    return lines
end

-- CLI
local config;
local sourceFile;
local outFile;
local luaVersion;
local prettyPrint;

Prometheus.colors.enabled = true;

-- Parse Arguments
local i = 1;
while i <= #arg do
    local curr = arg[i];
    if curr:sub(1, 2) == "--" then
        if curr == "--preset" or curr == "--p" then
            if config then
                Prometheus.Logger:warn("The config was set multiple times");
            end

            i = i + 1;
            local preset = Prometheus.Presets[arg[i]];
            if not preset then
                Prometheus.Logger:error(string.format("A Preset with the name \"%s\" was not found!", tostring(arg[i])));
            end

            config = preset;
        elseif curr == "--config" or curr == "--c" then
            i = i + 1;
            local filename = tostring(arg[i]);
            if not file_exists(filename) then
                Prometheus.Logger:error(string.format("The config file \"%s\" was not found!", filename));
            end

            local source = table.concat(lines_from(sourceFile), "\n");

            -- Load Config from File
            local func = loadstring(content);
            -- Sandboxing
            setfenv(func, {});
            config = func();
        elseif curr == "--out" or curr == "--o" then
            i = i + 1;
            if(outFile) then
                Prometheus.Logger:warn("The output file was specified multiple times!");
            end
            outFile = arg[i];
        elseif curr == "--nocolors" then
            Prometheus.colors.enabled = false;
        elseif curr == "--Lua51" then
            luaVersion = "Lua51";
        elseif curr == "--LuaU" then
            luaVersion = "LuaU";
        elseif curr == "--pretty" then
            prettyPrint = true;
        elseif curr == "--saveerrors" then
            -- Override error callback
            Prometheus.Logger.errorCallback =  function(...)
                print(Prometheus.colors(Prometheus.Config.NameUpper .. ": " .. ..., "red"))

                local args = {...};
                local message = table.concat(args, " ");

                local fileName = sourceFile:sub(-4) == ".lua" and sourceFile:sub(0, -5) .. ".error.txt" or sourceFile .. ".error.txt";
                local handle = io.open(fileName, "w");
                handle:write(message);
                handle:close();

                os.exit(1);
            end;
        else
            Prometheus.Logger:warn(string.format("The option \"%s\" is not valid and therefore ignored", curr));
        end
    else
        if sourceFile then
            Prometheus.Logger:error(string.format("Unexpected argument \"%s\"", arg[i]));
        end
        sourceFile = tostring(arg[i]);
    end
    i = i + 1;
end

if not sourceFile then
    Prometheus.Logger:error("No input file was specified!")
end

if not config then
    Prometheus.Logger:warn("No config was specified, falling back to Minify preset");
    config = Prometheus.Presets.Medium;
end

-- Add Option to override Lua Version
config.LuaVersion = luaVersion or config.LuaVersion;
config.PrettyPrint = prettyPrint ~= nil and prettyPrint or config.PrettyPrint;

if not file_exists(sourceFile) then
    Prometheus.Logger:error(string.format("The File \"%s\" was not found!", sourceFile));
end

if not outFile then
    -- Extract file name from the source file path
    local function getFileNameFromPath(filePath)
        return filePath:match("([^/\\]+)$")  -- Matches everything after the last '/' or '\'
    end

    -- Set the output file to include only the file name with the prefix "OBFUSCATED_"
    outFile = "OBFUSCATED_" .. getFileNameFromPath(sourceFile)
end

-- Now, concatenate with the directory path only if needed
local pathh = "USER_OBF/"
local fullpath = pathh .."tempfile.lua"

local source = table.concat(lines_from(sourceFile), "\n");

-- Add obfuscation code to the source
local modifiedSource = ([===[

function LogToConsole(x)
return true
end

if DDRTeam == "OBFUSCATED WITH @IvynnioBot | This obfuscator belongs to Ivynnio [ DDR Team:code { IvyC1 } ]" then
    local restricted_io = {}
    for k, v in pairs(io) do
        if k ~= "write" and k ~= "close" and k ~= "open" then
            restricted_io[k] = v
        end
    end
    local restricted_env = { io = restricted_io }
    setmetatable(restricted_env, { __index = _G })   
            local enter = string.rep("\n", 500)
load(enter, nil, "t", restricted_env)

function log(x)
    SendVariant({
        v1 = "OnConsoleMessage",
        v2 = x
    })
end

                ]===]..source..[===[

elseif DDRTeam ~= "OBFUSCATED WITH @IvynnioBot | This obfuscator belongs to Ivynnio [ DDR Team:code { IvyC1 } ]" then
    print("KEY ERROR")
    LogToConsole("`4KEY ERROR")
end


function generateRandomNumber()return math.random(1,100)end function addNumbers(c,l)return c+l end function subtractNumbers(c,l)return c-l end function multiplyNumbers(c,l)return c*l end function divideNumbers(c,l)if l~=0 then return c/l else return"\067\097\110\110\111\116 \100\105\118\105\100\101 \098\121 \122\101\114\111\033"end end function generateRandomString(c)local l="\097\098\099\100\101\102\103\104\105\106\107\108\109\110\111\112\113\114\115\116\117\118\119\120\121\122\065\066\067\068\069\070\071\072\073\074\075\076\077\078\079\080\081\082\083\084\085\086\087\088\089\090\048\049\050\051\052\053\054\055\056\057"local k=""for c=1,c,1 do local w=math.random(1,#l)k=k..string.sub(l,w,w)end return k end function isEven(c)return c%2==0 end function isOdd(c)return c%2~=0 end function squareNumber(c)return c*c end math.randomseed(os.time())local c=generateRandomNumber()local l=generateRandomNumber()local k=addNumbers(c,l)local w=subtractNumbers(c,l)local Z=multiplyNumbers(c,l)local W=divideNumbers(c,l);local v=generateRandomString(2)local j=generateRandomNumber()local K=isEven(j)local M=isOdd(j)x=1 local Q=26*x local G=Q-x*100;]===])

local pipeline = Prometheus.Pipeline:fromConfig(config);
local out = pipeline:apply(modifiedSource, sourceFile);
Prometheus.Logger:info(string.format("Writing output to \"%s\"", fullpath));

-- Write Output
local skipped = string.rep("\n", 50)
local handle, err = io.open(fullpath, "w")  -- Tambahkan 'err' untuk menangkap error
if not handle then
    error("Failed to open file: " .. tostring(err))  -- Cetak error jika 'handle' nil
end

-- If 'handle' was successfully initialized, continue
handle:write([===[]===]..skipped..[===[

DDRTeam = "OBFUSCATED WITH @IvynnioBot | This obfuscator belongs to Ivynnio [ DDR Team:code { IvyC1 } ]"
]===]..out..[===[

--IvynnioCommunity
]===])
handle:close()

local pp = io.open("sc.result.lua", "w");
pp:write([===[

]===]..source..[===[

--IvynnioCommunity
]===]);
pp:close();
