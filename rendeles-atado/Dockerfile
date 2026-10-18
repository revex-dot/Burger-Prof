FROM node:22-bookworm-slim

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY public ./public

# A /data mappába kell a tartós tárhelyet (volume) csatolni: itt van az SQLite adatbázis.
# Rootként fut, mert a platformok volume-jai root tulajdonúak; a program kifelé nem nyit más portot.
ENV NODE_ENV=production \
    PORT=3000 \
    DB_PATH=/data/burgerprof.db \
    TZ=Europe/Budapest
EXPOSE 3000

CMD ["node", "src/server.js"]
