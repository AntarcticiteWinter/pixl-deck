import { createApp } from 'vue';
import App from './App.vue';
import './style.css';
import { initSettings } from './stores/settings';
import { initPwa } from './pwa';

initSettings();
createApp(App).mount('#app');
initPwa();
