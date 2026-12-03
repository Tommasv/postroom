import '@fontsource-variable/inter'
import { createApp } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'
import App from './App.vue'
import './style.css'
import './theme'
import { startNotifications } from './notifications'
import InboxView from './views/InboxView.vue'

const router = createRouter({
    history: createWebHistory(),
    routes: [
        {
            path: '/',
            component: InboxView,
        },
        {
            path: '/messages/:id',
            component: InboxView,
        },
    ],
})

if (new URL(document.baseURI).username === '') {
    startNotifications(router)
    createApp(App).use(router).mount('#app')
} else {
    window.location.replace(window.location.href)
}
