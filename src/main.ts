import { createApp } from 'vue';
import router from './router';
import App from './App.vue';
import { vReveal } from './directives/reveal';
import './style.css';

const app = createApp(App);
app.directive('reveal', vReveal);
app.use(router);
app.mount('#app');

// 便于截图 / 低性能设备预览：在 URL 加 ?motion=off 可关闭入场动效
if (new URLSearchParams(window.location.search).get('motion') === 'off') {
  document.documentElement.classList.add('no-motion');
}
