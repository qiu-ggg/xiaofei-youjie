# 支付宝沙箱支付：从演练到真实跑通

> 关键结论（2026-11-17 实测）：服务端下单、验签、幂等、权益派生四段逻辑已用本地演练密钥真实验证通过；**沙箱网关真付费尚未跑通**，因为本机没有任何真实沙箱应用密钥。不要伪造订单、收入或用户数。下面是邱帅本人用自己的支付宝账号完成最后一步的清单。

## 1. 先跑演练（不需要任何密钥，约 1 分钟）

```bash
cd improved-source
node scripts/pay-sandbox-test.mjs
```

演练会本地生成一对 RSA 密钥（仅存内存，结束即删），验证：下单表单生成、网关查询（假 appId 会被明确拒绝并记录返回码）、异步通知验签通过/金额篡改被拒/重复通知幂等、权益到账与消费。日志写到 `../pay-sandbox-drill.log`（improved/ 根目录，不进提交包）。

## 2. 创建真实沙箱应用（邱帅操作，约 10 分钟）

1. 登录 [支付宝开放平台](https://open.alipay.com/)（用参赛的支付宝账号）。
2. 进入「沙箱应用」→ 创建/查看沙箱应用，记下 **appId**。
3. 在沙箱应用页「接口加签方式」选 **公钥模式**，生成 RSA2 密钥对（或用开放平台的密钥生成工具），得到**应用私钥**（PKCS#1 原始字符串，不含 `-----BEGIN/END-----` 头尾、不含换行）与**应用公钥**。
4. 把应用公钥填回开放平台，平台会返回**支付宝公钥**（同样是不含 PEM 头尾的原始字符串）。
5. 在沙箱应用页记下**沙箱买家账号**（用户名+密码+支付密码），付款时用它登录沙箱收银台。

## 3. 把密钥配进本机（只放本机，绝不提交）

二选一：

**方式 A：配置文件**（推荐本地调试）——在项目根目录新建 `.alipay-sandbox.json`（已被 `.gitignore` 忽略）：

```json
{
  "appIds": [
    {
      "appId": "你的沙箱 appId",
      "sellerId": "你的沙箱 PID（可选）",
      "appPrivatePkcsKey": "应用私钥原始字符串（不含 PEM 头尾）",
      "alipayPublicKey": "支付宝公钥原始字符串（不含 PEM 头尾）"
    }
  ]
}
```

**方式 B：环境变量**：

```bash
export ALIPAY_APP_ID="你的沙箱 appId"
export ALIPAY_APP_PRIVATE_KEY="应用私钥原始字符串"
export ALIPAY_PUBLIC_KEY="支付宝公钥原始字符串"
# 可选：ALIPAY_SELLER_ID、ALIPAY_GATEWAY（默认沙箱网关）、ALIPAY_NOTIFY_URL（需公网地址才生效）
```

检查清单：`GET /api/pay/status` 应返回 `{"ready":true,"gateway":"sandbox"}`；若返回 503，按返回的 reason 逐项核对（缺字段 / 含 PEM 头尾 / 含空白都会明确报错）。

## 4. 跑真实沙箱全链路

```bash
node scripts/pay-sandbox-test.mjs --real
```

脚本会下单单次报告（¥9.90），打印订单号；请在浏览器里打开支付表单，用沙箱买家账号完成支付；脚本每 10 秒轮询 `/api/pay/query` 最多 5 分钟，支付成功后确认权益到账（单次权益 1 次）。

**只有 `--real` 跑出 `pay-query-paid: PASS`，才算“沙箱全链路真实跑通”。** 演练模式的通过不等于网关付费通过，两者不要混淆。

## 5. 切到真实收款（提交前必须做，比赛要求真实付费）

1. 在支付宝开放平台创建**正式应用**并完成上线/签约「AI 网页应用收款」（或赛事要求的收款产品），拿到正式 appId 与正式密钥。
2. 部署到公网域名，设置环境变量：
   - `ALIPAY_GATEWAY=https://openapi.alipay.com/gateway.do`
   - `PUBLIC_BASE_URL=https://你的正式域名`
   - `ALIPAY_NOTIFY_URL=https://你的正式域名/api/alipay/notify`（必须公网可达，否则异步通知收不到，靠 /api/pay/query 主动查单兜底）
3. 用正式环境重新跑一遍 `--real`（金额用最小可测的单次报告 ¥9.90），确认订单 PAID、权益到账、退款接口可用。
4. 提交材料里只写真实沙箱/正式测试的订单号、金额与时间，注明“沙箱测试订单，非真实收入”；真实收入数据以支付宝开放平台账单为准，不要手写数字。

## 6. 常见失败

| 现象 | 原因 / 做法 |
|---|---|
| `/api/pay/status` ready=false，ALIPAY_CONFIG_MISSING | 未配密钥，按第 3 节配好后重启服务 |
| 含 PEM 头尾 / 含空白 | 私钥与公钥必须是连续原始字符串，去掉头尾与换行 |
| 下单成功但沙箱收银台提示应用不存在 | appId 与密钥不匹配，或用的是正式 appId 却走了沙箱网关 |
| 支付成功但订单仍 PENDING | 异步通知需公网地址；本机测试靠回跳页轮询 /api/pay/query 确认，不要把回跳当成功依据 |
| 退款失败 | 先确认订单 PAID 且累计退款不超过实付，退款成功以 refund_status=REFUND_SUCCESS 为准 |
