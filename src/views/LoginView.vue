<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { ArrowRight, Check, ShieldCheck, Mail, Info, Lock } from 'lucide-vue-next';
import Logo from '@/components/Logo.vue';
import { useAuth } from '@/composables/useAuth';

const router = useRouter();
const route = useRoute();
const { signUp, verifySignup, resendSignup, signIn, sendResetCode, resetPassword } = useAuth();

/** 登录 / 注册 / 忘记密码，三种形态共用一个页面。 */
const mode = ref<'login' | 'register' | 'forgot'>('login');
const email = ref('');
const password = ref('');
const newPassword = ref('');
const code = ref('');
const agree = ref(false);
const countdown = ref(0);
const error = ref('');
const busy = ref(false);
const codeBusy = ref(false);
/** 注册或重置密码的验证码是否已发送 */
const sent = ref(false);
let timer: number | undefined;

const emailOk = computed(() => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim()));
const passwordOk = computed(() => password.value.length >= 6);
const newPasswordOk = computed(() => newPassword.value.length >= 6);
const codeOk = computed(() => /^\d{6,10}$/.test(code.value.trim()));
const canSend = computed(() => emailOk.value && countdown.value <= 0 && !busy.value);
const canLogin = computed(() => emailOk.value && password.value.length > 0);
const canRegister = computed(() => emailOk.value && passwordOk.value && agree.value);
const canVerifySignup = computed(() => sent.value && emailOk.value && codeOk.value);
const canReset = computed(() => sent.value && emailOk.value && codeOk.value && newPasswordOk.value);

function startCountdown() {
  countdown.value = 60;
  timer = window.setInterval(() => {
    countdown.value -= 1;
    if (countdown.value <= 0) window.clearInterval(timer);
  }, 1000);
}

function switchMode(next: 'login' | 'register' | 'forgot') {
  mode.value = next;
  error.value = '';
  sent.value = false;
  code.value = '';
  countdown.value = 0;
  if (timer) window.clearInterval(timer);
}

function goAfterLogin() {
  const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : '/profile';
  router.replace(redirect);
}

async function submitLogin() {
  if (!canLogin.value || busy.value) return;
  error.value = '';
  busy.value = true;
  const result = await signIn(email.value, password.value);
  busy.value = false;
  if (!result.ok) {
    error.value = result.error || '登录失败，请稍后重试';
    // 邮箱还没验证：切到注册验证那一步，重新发码。
    if (result.needsConfirmation) {
      mode.value = 'register';
      sent.value = false;
    }
    return;
  }
  goAfterLogin();
}

async function submitRegister() {
  if (!canRegister.value || busy.value) return;
  error.value = '';
  busy.value = true;
  const result = await signUp(email.value, password.value);
  busy.value = false;
  if (!result.ok) {
    error.value = result.error || '注册失败，请稍后重试';
    if (result.alreadyRegistered) mode.value = 'login';
    return;
  }
  if (result.loggedIn) {
    goAfterLogin();
    return;
  }
  sent.value = true;
  startCountdown();
}

async function submitVerifySignup() {
  if (!canVerifySignup.value || codeBusy.value) return;
  error.value = '';
  codeBusy.value = true;
  const result = await verifySignup(email.value, code.value);
  codeBusy.value = false;
  if (!result.ok) {
    error.value = result.error || '验证失败，请稍后重试';
    return;
  }
  goAfterLogin();
}

async function resend() {
  if (!canSend.value) return;
  error.value = '';
  busy.value = true;
  const result = await resendSignup(email.value);
  busy.value = false;
  if (!result.ok) {
    error.value = result.error || '验证码发送失败，请稍后重试';
    return;
  }
  startCountdown();
}

async function sendReset() {
  if (!canSend.value) return;
  error.value = '';
  busy.value = true;
  const result = await sendResetCode(email.value);
  busy.value = false;
  if (!result.ok) {
    error.value = result.error || '验证码发送失败，请稍后重试';
    return;
  }
  sent.value = true;
  startCountdown();
}

async function submitReset() {
  if (!canReset.value || codeBusy.value) return;
  error.value = '';
  codeBusy.value = true;
  const result = await resetPassword(email.value, code.value, newPassword.value);
  codeBusy.value = false;
  if (!result.ok) {
    error.value = result.error || '重置失败，请稍后重试';
    return;
  }
  goAfterLogin();
}

onBeforeUnmount(() => timer && window.clearInterval(timer));
</script>

<template>
  <div class="grid min-h-[calc(100vh-68px)] lg:grid-cols-[1.05fr_1fr]">
    <!-- 左侧品牌面板 -->
    <div class="relative hidden min-w-0 overflow-hidden bg-[linear-gradient(150deg,#0E3059_0%,#123B70_42%,#1D4ED8_100%)] p-12 lg:flex lg:flex-col lg:justify-between">
      <div
        class="pointer-events-none absolute -right-24 top-10 h-[420px] w-[420px] rounded-full bg-[radial-gradient(circle_at_center,rgba(147,197,253,0.22),rgba(147,197,253,0)_68%)]"
      />
      <svg class="pointer-events-none absolute inset-0 h-full w-full opacity-[0.14]" aria-hidden="true">
        <defs>
          <pattern id="login-grid" width="44" height="44" patternUnits="userSpaceOnUse">
            <path d="M44 0H0V44" fill="none" stroke="#ffffff" stroke-width="0.6" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#login-grid)" />
      </svg>

      <div class="relative">
        <Logo tone="light" />
      </div>

      <div class="relative max-w-[440px]">
        <p class="text-[12px] font-medium uppercase tracking-[0.16em] text-brand-200">Consumer Resolve</p>
        <h2 class="mt-4 text-[30px] leading-[1.4] tracking-[-0.025em] text-white">
          你遇到的事，<br />很可能已经有人走通过。
        </h2>
        <p class="mt-4 text-[13.5px] leading-[1.85] text-white/60">
          200 个官方案例与 79 条现行法条，按纠纷类型与处理结果整理。先把情况看清楚，再决定怎么走。
        </p>

        <div class="mt-10 space-y-3.5">
          <div v-for="t in ['看清对方常用的推责话术', '找到已经拿到结果的相似案例', '拿到能照着说的协商表达']" :key="t" class="flex items-center gap-3">
            <span class="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-white/10 text-white">
              <Check :size="11" />
            </span>
            <span class="text-[13px] text-white/75">{{ t }}</span>
          </div>
        </div>
      </div>

      <div class="relative flex items-center gap-2 text-[11.5px] text-white/40">
        <ShieldCheck :size="13" />
        案例内容经审核后公开 · 个人信息默认私密
      </div>
    </div>

    <!-- 右侧表单 -->
    <div class="flex min-w-0 items-center justify-center px-5 py-14 sm:px-10">
      <div class="w-full max-w-[380px]">
        <h1 class="text-[24px] tracking-[-0.025em]">
          {{ mode === 'login' ? '登录' : mode === 'register' ? '注册' : '忘记密码' }}
        </h1>
        <p class="mt-2 text-[13px] text-ink-muted">
          {{ mode === 'login'
            ? '用邮箱加密码登录，不用收验证码。'
            : mode === 'register'
              ? '注册用邮箱加密码，再输入发到邮箱的验证码完成验证。'
              : '输入邮箱收重置验证码，验证后设一个新密码。' }}
        </p>

        <!-- 登录 / 注册切换 -->
        <div v-if="mode !== 'forgot'" class="mt-6 grid grid-cols-2 gap-1 rounded-[10px] bg-canvas p-1">
          <button
            class="rounded-[8px] py-2 text-[13px] transition-colors"
            :class="mode === 'login' ? 'bg-white font-medium text-ink shadow-sm' : 'text-ink-muted'"
            @click="switchMode('login')"
          >
            登录
          </button>
          <button
            class="rounded-[8px] py-2 text-[13px] transition-colors"
            :class="mode === 'register' ? 'bg-white font-medium text-ink shadow-sm' : 'text-ink-muted'"
            @click="switchMode('register')"
          >
            注册
          </button>
        </div>

        <div class="mt-7 space-y-4">
          <div>
            <label class="text-[12.5px] text-ink-muted">邮箱</label>
            <div class="relative mt-1.5">
              <span class="absolute left-3.5 top-1/2 flex -translate-y-1/2 items-center text-[13px] text-ink-faint">
                <Mail :size="14" />
              </span>
              <input
                v-model="email"
                type="email"
                inputmode="email"
                autocomplete="email"
                maxlength="64"
                class="field !pl-[38px]"
                placeholder="请输入邮箱"
                @keydown.enter="mode === 'login' ? submitLogin() : mode === 'register' ? submitRegister() : sendReset()"
              />
            </div>
          </div>

          <!-- 登录：密码 -->
          <div v-if="mode === 'login'">
            <label class="text-[12.5px] text-ink-muted">密码</label>
            <div class="relative mt-1.5">
              <span class="absolute left-3.5 top-1/2 flex -translate-y-1/2 items-center text-[13px] text-ink-faint">
                <Lock :size="14" />
              </span>
              <input
                v-model="password"
                type="password"
                autocomplete="current-password"
                maxlength="72"
                class="field !pl-[38px]"
                placeholder="请输入密码"
                @keydown.enter="submitLogin"
              />
            </div>
          </div>

          <!-- 注册：密码 -->
          <div v-if="mode === 'register' && !sent">
            <label class="text-[12.5px] text-ink-muted">密码</label>
            <div class="relative mt-1.5">
              <span class="absolute left-3.5 top-1/2 flex -translate-y-1/2 items-center text-[13px] text-ink-faint">
                <Lock :size="14" />
              </span>
              <input
                v-model="password"
                type="password"
                autocomplete="new-password"
                maxlength="72"
                class="field !pl-[38px]"
                placeholder="至少 6 位"
                @keydown.enter="submitRegister"
              />
            </div>
          </div>

          <!-- 注册：验证码 -->
          <div v-if="mode === 'register' && sent">
            <label class="text-[12.5px] text-ink-muted">邮箱验证码</label>
            <div class="mt-1.5 flex gap-2">
              <input
                v-model="code"
                type="text"
                inputmode="numeric"
                maxlength="10"
                class="field flex-1 tracking-[0.3em]"
                placeholder="输入验证码"
                @keydown.enter="submitVerifySignup"
              />
              <button
                class="btn-secondary shrink-0 !px-4 !text-[12.5px]"
                :disabled="!canSend"
                @click="resend"
              >
                {{ countdown > 0 ? `${countdown}s 后重发` : '重新发送' }}
              </button>
            </div>
            <p class="mt-1.5 text-[11px] text-ink-faint">验证码已发送到 {{ email }}。如果没有收到验证码，检查一下邮箱垃圾箱。</p>
          </div>

          <!-- 忘记密码：验证码 + 新密码 -->
          <div v-if="mode === 'forgot' && sent">
            <label class="text-[12.5px] text-ink-muted">重置验证码</label>
            <div class="mt-1.5 flex gap-2">
              <input
                v-model="code"
                type="text"
                inputmode="numeric"
                maxlength="10"
                class="field flex-1 tracking-[0.3em]"
                placeholder="输入验证码"
                @keydown.enter="submitReset"
              />
              <button
                class="btn-secondary shrink-0 !px-4 !text-[12.5px]"
                :disabled="!canSend"
                @click="sendReset"
              >
                {{ countdown > 0 ? `${countdown}s 后重发` : '重新发送' }}
              </button>
            </div>
            <p class="mt-1.5 text-[11px] text-ink-faint">验证码已发送到 {{ email }}。如果没有收到验证码，检查一下邮箱垃圾箱。</p>
            <label class="mt-4 block text-[12.5px] text-ink-muted">新密码</label>
            <div class="relative mt-1.5">
              <span class="absolute left-3.5 top-1/2 flex -translate-y-1/2 items-center text-[13px] text-ink-faint">
                <Lock :size="14" />
              </span>
              <input
                v-model="newPassword"
                type="password"
                autocomplete="new-password"
                maxlength="72"
                class="field !pl-[38px]"
                placeholder="至少 6 位"
                @keydown.enter="submitReset"
              />
            </div>
          </div>

          <p v-if="error" class="rounded-md bg-red-50 px-3 py-2 text-[12px] text-red-600">{{ error }}</p>

          <label v-if="mode === 'register' && !sent" class="flex cursor-pointer items-start gap-2.5 pt-1">
            <span
              class="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-[4px] border transition-all"
              :class="agree ? 'border-brand bg-brand text-white' : 'border-line bg-white'"
            >
              <Check v-if="agree" :size="10" />
            </span>
            <input v-model="agree" type="checkbox" class="hidden" />
            <span class="text-[11.5px] leading-[1.6] text-ink-muted">
              我已阅读并同意
              <a href="#" class="text-brand hover:underline underline-offset-2">《用户协议》</a>
              与
              <a href="#" class="text-brand hover:underline underline-offset-2">《隐私政策》</a>
            </span>
          </label>

          <button v-if="mode === 'login'" class="btn-primary w-full" :disabled="!canLogin || busy" @click="submitLogin">
            {{ busy ? '正在登录…' : '登录' }}
            <ArrowRight v-if="!busy" :size="15" />
          </button>
          <!-- 登录页左下角：忘记密码；右下角：去注册 -->
          <div v-if="mode === 'login'" class="flex items-center justify-between pt-1 text-[12.5px]">
            <button class="text-brand hover:underline underline-offset-2" @click="switchMode('forgot')">忘记密码？</button>
            <button class="text-ink-muted hover:text-brand hover:underline underline-offset-2" @click="switchMode('register')">
              没有账号？去注册
            </button>
          </div>
          <button v-if="mode === 'register' && !sent" class="btn-primary w-full" :disabled="!canRegister || busy" @click="submitRegister">
            {{ busy ? '正在注册…' : '注册并发送验证码' }}
            <ArrowRight v-if="!busy" :size="15" />
          </button>
          <button v-if="mode === 'register' && sent" class="btn-primary w-full" :disabled="!canVerifySignup || codeBusy" @click="submitVerifySignup">
            {{ codeBusy ? '正在验证…' : '验证并注册' }}
            <ArrowRight v-if="!codeBusy" :size="15" />
          </button>
          <button v-if="mode === 'forgot' && !sent" class="btn-primary w-full" :disabled="!canSend || busy" @click="sendReset">
            {{ busy ? '正在发送…' : '发送重置验证码' }}
            <ArrowRight v-if="!busy" :size="15" />
          </button>
          <button v-if="mode === 'forgot' && sent" class="btn-primary w-full" :disabled="!canReset || codeBusy" @click="submitReset">
            {{ codeBusy ? '正在重置…' : '重设密码并登录' }}
            <ArrowRight v-if="!codeBusy" :size="15" />
          </button>

          <p v-if="mode === 'forgot'" class="text-center text-[12px] text-ink-muted">
            想起来了？
            <button class="text-brand hover:underline underline-offset-2" @click="switchMode('login')">返回登录</button>
          </p>
        </div>

        <p class="mt-7 flex items-start gap-1.5 rounded-[8px] bg-canvas px-3 py-2.5 text-[11px] leading-relaxed text-ink-faint">
          <Info :size="12" class="mt-0.5 shrink-0" />
          登录后账号名显示为脱敏邮箱（如 abc***@qq.com），换设备登录后账号还在。
        </p>

        <p class="mt-6 text-center text-[11.5px] text-ink-faint">
          先随便看看？
          <RouterLink to="/cases" class="text-ink-muted underline-offset-4 hover:text-brand hover:underline">
            以访客身份浏览案例
          </RouterLink>
        </p>
      </div>
    </div>
  </div>
</template>
