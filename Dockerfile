# Dockerfile
FROM node:20-alpine

WORKDIR /app
COPY app.js ./
RUN npm init -y \
 && npm i express cors swagger-ui-express

# Папка для данных
VOLUME ["/data"]
ENV PORT=5000
ENV DATA_FILE=/data/taskhub.json

EXPOSE 5000
CMD ["node", "app.js"]
