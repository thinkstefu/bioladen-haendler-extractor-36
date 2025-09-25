FROM apify/actor-node:18
COPY package*.json ./
RUN npm ci --omit=dev
COPY . ./
CMD ["node", "src/main.js"]
