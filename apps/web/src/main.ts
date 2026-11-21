import { createApp } from 'vue';
import App from './App.vue';
import { initializeAppearance } from './appearance';

initializeAppearance();
createApp(App).mount('#app');
