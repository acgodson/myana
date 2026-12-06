FROM node:23-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
ENV MYANA_HOME=/data PORT=8080
EXPOSE 8080
CMD ["sh", "-c", "exec ./bin/myana serve --http ${PORT} --host 0.0.0.0"]
