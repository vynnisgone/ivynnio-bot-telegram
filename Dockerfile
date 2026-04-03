FROM node:18-slim

# Install hanya Lua 5.1 (sama dengan Termux Anda) dan tools esensial
RUN apt-get update && apt-get install -y \
    lua5.1 \
    lua5.1-dev \
    build-essential \
    wget \
    curl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && apt-get clean

# Create directories untuk obfuscation
RUN mkdir -p /app/temp /app/MyScript /app/USER_OBF && \
    chmod 755 /app/temp /app/MyScript /app/USER_OBF

# Set working directory
WORKDIR /app

# Copy package files pertama (untuk caching)
COPY package*.json ./
RUN npm install

# Copy semua file aplikasi
COPY . .

# Fix line endings (CRLF -> LF) untuk file Lua
RUN if [ -f cli.lua ]; then sed -i 's/\r$//' cli.lua; fi && \
    if [ -f csn_source.lua ]; then sed -i 's/\r$//' csn_source.lua; fi && \
    if [ -f loader.lua ]; then sed -i 's/\r$//' loader.lua; fi

# Set permissions
RUN chmod 644 *.lua 2>/dev/null || true && \
    chmod 755 /app

# Verify Lua installation
RUN lua5.1 -v && which lua5.1

# Create symlink untuk consistency
RUN ln -sf /usr/bin/lua5.1 /usr/local/bin/lua

# Expose port (sesuaikan dengan aplikasi Anda)
EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD curl -f http://localhost:3000/health || exit 1

# Start aplikasi
CMD ["node", "index.js"]
