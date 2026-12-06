FROM node:23-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
ENV MYANA_HOME=/data PORT=8080 MYANA_PUBLIC=1
EXPOSE 8080
CMD ["sh", "-c", "mkdir -p /data/index && cp -n seed/index/*.json /data/index/ && exec ./bin/myana serve --http ${PORT} --host 0.0.0.0"]
