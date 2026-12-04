<script setup lang="ts">
import { ref } from 'vue';
import { Camera, ImagePlus, Loader2, X } from 'lucide-vue-next';
import { buildAuthHeaders, useAuth } from '@/composables/useAuth';

/**
 * 消费有解 · 拍照即查（2026-11-24）
 *
 * 拍商品 / 单据 / 合同的照片 → 客户端 canvas 压缩 → POST /api/vision/analyze
 * → 成功时把识别出的事实文本 emit 给父组件（AssistantView 接过去做 AI 诊断），
 * 失败时把后端给的 message 原样显示在这里（降级提示，不假装识别成功）。
 *
 * 挂载说明：本组件只负责拍照 + 识别；由 AssistantView 负责引入并处理
 * analyzed 事件。登录态从 useAuth 取 access token，未登录时提示先登录。
 */

const emit = defineEmits<{
  (e: 'analyzed', payload: { factsText: string; description: string }): void;
}>();

const { getAccessToken, authed } = useAuth();

const previewUrl = ref('');
const question = ref('');
const loading = ref(false);
const message = ref('');
const fileInput = ref<HTMLInputElement | null>(null);

const MAX_EDGE = 1024; // 最长边 ≤1024px
const TARGET_BYTES = 1024 * 1024; // 目标 base64 ≤ 1MB（服务端上限 1.5MB，留余量）

function resetState() {
  message.value = '';
}

/** 选图后先在本地压缩，再发请求；压缩失败或超 1MB 都直接提示，不发请求。 */
function onFileChange(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  resetState();
  if (!file.type.startsWith('image/')) {
    message.value = '请选择一张图片。';
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      try {
        previewUrl.value = compressImage(img);
        void analyze();
      } catch {
        message.value = '这张照片读不出来，换一张试试。';
      }
    };
    img.onerror = () => {
      message.value = '这张照片读不出来，换一张试试。';
    };
    img.src = String(reader.result);
  };
  reader.onerror = () => {
    message.value = '这张照片读不出来，换一张试试。';
  };
  reader.readAsDataURL(file);
}

/** canvas 压缩：最长边 ≤1024，JPEG 质量 0.8 起步；仍超 1MB 就逐档降质量。 */
function compressImage(img: HTMLImageElement): string {
  const scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 不可用');
  ctx.drawImage(img, 0, 0, width, height);
  let quality = 0.8;
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  while (dataUrl.length > TARGET_BYTES * 1.37 && quality > 0.3) {
    quality -= 0.2;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  if (dataUrl.length > TARGET_BYTES * 1.37) {
    throw new Error('照片压缩后还是太大');
  }
  return dataUrl;
}

async function analyze() {
  if (!previewUrl.value || loading.value) return;
  if (!authed.value) {
    message.value = '请先登录再用拍照识别。';
    return;
  }
  loading.value = true;
  message.value = '';
  try {
    const token = await getAccessToken();
    const res = await fetch('/api/vision/analyze', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...buildAuthHeaders(token),
      },
      body: JSON.stringify({ image: previewUrl.value, question: question.value.trim() || undefined }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      message?: string;
      description?: string;
      factsText?: string;
    };
    if (res.status === 401) {
      message.value = data.message || '请先登录再用拍照识别。';
      return;
    }
    if (!res.ok || !data.ok) {
      // 后端给的 message 原样显示（降级提示：未配置 / 没认出来 / 图太大）。
      message.value = data.message || '这次没认出来，换张清楚点的照片或直接用文字描述。';
      return;
    }
    message.value = '';
    emit('analyzed', { factsText: data.factsText || '', description: data.description || '' });
  } catch {
    message.value = '网络异常，请稍后重试。';
  } finally {
    loading.value = false;
  }
}

function clearPhoto() {
  previewUrl.value = '';
  question.value = '';
  message.value = '';
  if (fileInput.value) fileInput.value.value = '';
}

function pickFile() {
  resetState();
  fileInput.value?.click();
}
</script>

<template>
  <div class="rounded-[14px] border border-line bg-white p-4 text-left shadow-sm">
    <p class="flex items-center gap-1.5 text-[13.5px] font-medium text-ink">
      <Camera :size="16" class="text-brand" />
      拍照即查
    </p>
    <p class="mt-1 text-[12px] leading-relaxed text-ink-muted">
      拍商品、单据、合同或聊天记录，我先把照片里的商家、金额、日期认出来，再帮你分析。
    </p>

    <input ref="fileInput" type="file" accept="image/*" class="hidden" @change="onFileChange" />

    <div v-if="previewUrl" class="relative mt-3">
      <img :src="previewUrl" alt="待识别的照片" class="h-[240px] w-full rounded-[10px] border border-line object-contain bg-canvas" />
      <button
        class="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white"
        aria-label="换一张照片"
        @click="clearPhoto"
      >
        <X :size="15" />
      </button>
    </div>

    <div class="mt-3 flex gap-2">
      <button class="btn-primary flex-1 !min-h-[44px] !text-[13px]" :disabled="loading" @click="previewUrl ? analyze() : pickFile()">
        <Loader2 v-if="loading" :size="15" class="animate-spin" />
        <ImagePlus v-else :size="15" />
        {{ loading ? '正在识别…' : previewUrl ? '重新识别' : '拍照 / 选图' }}
      </button>
      <button
        v-if="previewUrl"
        class="chip !min-h-[44px] !px-4 !text-[13px]"
        :disabled="loading"
        @click="pickFile"
      >
        换一张
      </button>
    </div>

    <input
      v-if="previewUrl"
      v-model="question"
      type="text"
      maxlength="200"
      placeholder="补充一句：这张图是什么？（选填，比如“健身房的办卡合同”）"
      class="mt-2 h-[42px] w-full rounded-[10px] border border-line bg-canvas/40 px-3 text-[13px] text-ink outline-none placeholder:text-ink-faint focus:border-brand-200"
      @keydown.enter.prevent="analyze"
    />

    <p v-if="message" class="mt-3 rounded-[10px] bg-amber-50 px-3 py-2.5 text-[12.5px] leading-relaxed text-amber-800">
      {{ message }}
    </p>
    <p v-else-if="previewUrl && !loading" class="mt-3 text-[12px] leading-relaxed text-ink-faint">
      识别出的商家、金额、日期会直接带进 AI 诊断，你再核对一下对不对。
    </p>
  </div>
</template>
