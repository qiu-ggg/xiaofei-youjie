# 消费有解 — ModelScope 创空间 Docker 部署镜像
# 多阶段构建：先构建前端产物，再用精简镜像跑 Express 单进程服务
# （前端 dist + /api/* 同源，监听平台要求的 7860 端口）
FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY server ./server
COPY kb ./kb
EXPOSE 7860
CMD ["node", "server/index.js"]
