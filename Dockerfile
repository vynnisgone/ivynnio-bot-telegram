FROM node:18

RUN apt-get update && \
    apt-get install -y lua5.1 lua5.1-dev lua5.2 lua5.2-dev lua5.3 lua5.3-dev lua5.4 lua5.4-dev luajit

WORKDIR /app

COPY . .

RUN npm install

EXPOSE 3006

CMD ["node", "index.js"]
