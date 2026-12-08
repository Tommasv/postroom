FROM node:24-slim
WORKDIR /compat
COPY package.json ./
RUN npm install --no-fund --no-audit --omit=dev && npm ls --depth=0
COPY compat.mjs entrypoint.sh ./
ENTRYPOINT ["sh", "entrypoint.sh"]
CMD ["node", "compat.mjs"]
