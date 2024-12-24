FROM node:18

RUN apt-get update && \
    apt-get install -y lua5.1 lua5.1-dev

WORKDIR /app

COPY . .

RUN npm install

EXPOSE 3006

CMD ["node", "index.js"]
