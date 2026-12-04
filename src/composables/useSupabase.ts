import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { ref } from 'vue';

/**
 * 前端 Supabase 客户端（2026-11-19 接入）。
 *
 * 部署在 ModelScope 时环境变量只在运行时注入，不能把 VITE_* 变量烤进构建产物，
 * 所以配置由服务端 GET /api/config 下发，前端在启动时拉取一次再懒创建客户端。
 * 服务端未配置时返回 null，调用方回落到本地演示行为，页面不报错。
 */
export interface SupabaseConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
}

/** null = 尚未确认；true = 已配置；false = 未配置（走本地演示）。 */
export const supabaseConfigured = ref<boolean | null>(null);

let clientPromise: Promise<SupabaseClient | null> | null = null;

async function fetchConfig(): Promise<SupabaseConfig | null> {
  try {
    const res = await fetch('/api/config');
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<SupabaseConfig>;
    const supabaseUrl = typeof data.supabaseUrl === 'string' ? data.supabaseUrl.trim() : '';
    const supabaseAnonKey = typeof data.supabaseAnonKey === 'string' ? data.supabaseAnonKey.trim() : '';
    if (!supabaseUrl || !supabaseAnonKey) return null;
    return { supabaseUrl, supabaseAnonKey };
  } catch {
    return null;
  }
}

/** 懒创建并缓存 Supabase 客户端；未配置时返回 null。 */
export function getSupabase(): Promise<SupabaseClient | null> {
  if (!clientPromise) {
    clientPromise = fetchConfig().then((config) => {
      if (!config) {
        supabaseConfigured.value = false;
        return null;
      }
      supabaseConfigured.value = true;
      // 会话默认存在 localStorage，换设备后重新登录；token 由 SDK 自动刷新。
      return createClient(config.supabaseUrl, config.supabaseAnonKey);
    });
  }
  return clientPromise;
}
