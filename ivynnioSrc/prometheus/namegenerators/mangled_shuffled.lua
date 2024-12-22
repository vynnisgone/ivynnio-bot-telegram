local util = require("prometheus.util");
local chararray = util.chararray;

-- Variabel yang lebih banyak untuk menghasilkan nama
local VarDigits = chararray("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_");
local VarStartDigits = chararray("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ");

-- Fungsi untuk menghasilkan nama unik
local function generateName(id, scope)
    local name = ''
    
    local d = id % #VarStartDigits
    id = (id - d) / #VarStartDigits
    name = name..VarStartDigits[d+1]
    
    -- Tambahkan variasi karakter dan pola pembentukan nama variabel
    local length = math.random(10, 17) -- Panjang nama variabel antara 5 hingga 15 karakter
    for i = 1, length do
        local randomPattern = math.random(1, 7) -- Pilih secara acak antara tiga pola pembentukan nama variabel yang berbeda
        if randomPattern == 1 then
            name = name..VarDigits[math.random(1, #VarDigits)]
        elseif randomPattern == 2 then
            name = name..VarStartDigits[math.random(1, #VarStartDigits)]
        else
            
        end
    end
    
    return name
end


-- Fungsi untuk mempersiapkan AST (Abstract Syntax Tree)
local function prepare(ast)
	util.shuffle(VarDigits);
	util.shuffle(VarStartDigits);
	-- Tambahkan logika tambahan di sini jika diperlukan
end

-- Return tabel dengan fungsi-fungsi yang diperlukan
return {
	generateName = generateName, 
	prepare = prepare
};
