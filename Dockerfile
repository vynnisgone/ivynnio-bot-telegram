FROM node:18

# Install dependencies, termasuk berbagai versi Lua dan chroot
RUN apt-get update && \
    apt-get install -y lua5.1 lua5.1-dev lua5.2 lua5.2-dev lua5.3 lua5.3-dev lua5.4 lua5.4-dev luajit \
    build-essential libseccomp-dev util-linux && \
    mkdir -p /sandbox && \
    chmod 700 /sandbox

# Buat user non-root untuk isolasi
RUN useradd -m sandbox_user && \
    chown -R sandbox_user /sandbox

# Set up working directory
WORKDIR /app

# Copy aplikasi Node.js ke dalam container
COPY . .

# Install dependencies aplikasi
RUN npm install

# Port aplikasi
EXPOSE 3006

# CMD untuk eksekusi Lua di dalam sandbox
CMD ["node", "index.js"]



