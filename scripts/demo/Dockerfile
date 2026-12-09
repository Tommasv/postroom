FROM mcr.microsoft.com/playwright:v1.65.2-noble
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg pngquant \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /demo
COPY package.json ./
RUN npm install --no-fund --no-audit && npm ls --depth=0
COPY capture.mjs ./
COPY emails ./emails
CMD ["node", "capture.mjs"]
