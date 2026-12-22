import { createApp } from 'vue';
import App from './App.vue';
import './style.css';
import { initSettings } from './stores/settings';

initSettings();
createApp(App).mount('#app');
