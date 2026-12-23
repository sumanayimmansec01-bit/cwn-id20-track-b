# ตัวประมวลผลจำลอง · ไม่มี dependency นอกจาก Node
FROM node:22-alpine
WORKDIR /app
COPY server.mjs ./
ENV PORT=8000 NODE_ENV=production
EXPOSE 8000
USER node
CMD ["node", "server.mjs"]
