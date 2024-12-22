import shutil
import os
import sys
import subprocess

def copy_file(source, destination):
    try:
        shutil.copy(source, destination)  # Copy source to the destination directory
        print(f"File copied successfully to {destination}")
    except Exception as e:
        print(f"Error: {e}")

def run_lua_script(file_name):
    try:
        result = subprocess.run(['lua', 'king/cli.lua', '--preset', 'Medium', f'king/USER_SRC/{file_name}'], capture_output=True, text=True)
        if result.returncode != 0:
            raise Exception(f"Lua script failed: {result.stderr}")
        print(f"Lua script executed successfully: {result.stdout}")
    except Exception as e:
        print(f"Error running Lua script: {e}")

# Check if two arguments (source and destination) are provided
if len(sys.argv) != 3:
    print("Usage: python run.py <source_file> <destination_file>")
    sys.exit(1)

source_file = sys.argv[1]
destination_file = sys.argv[2]

if not os.path.exists(source_file):
    print(f"Source file {source_file} not found.")
else:
    # Step 1: Copy the source file to the USER_SRC directory
    copy_file(source_file, f'king/USER_SRC/{os.path.basename(source_file)}')

    # Step 2: Run Lua obfuscation
    run_lua_script(os.path.basename(source_file))

    # Step 3: Move obfuscated file to the USER_OBF directory (this assumes Lua script saves to USER_OBF)
    obfuscated_file = f"king/USER_OBF/Obfuscated_{os.path.basename(source_file)}"
    copy_file(f'king/USER_OBF/Obfuscated_{os.path.basename(source_file)}', destination_file)
