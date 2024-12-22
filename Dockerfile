# Gunakan image Node.js sebagai base image
FROM node:18

# Install Lua dan dependensinya
RUN apt-get update && \
    apt-get install -y lua5.1 lua5.1-dev

# Set direktori kerja dalam container
WORKDIR /app

# Salin semua file proyek ke dalam container
COPY . .

# Install dependensi Node.js (misalnya bot Telegram, dll)
RUN npm install

# Ekspos port yang digunakan (sesuaikan jika perlu)
EXPOSE 3006

# Command untuk menjalankan bot (atau sesuaikan dengan perintah bot kamu)
CMD ["node", "index.js"]
