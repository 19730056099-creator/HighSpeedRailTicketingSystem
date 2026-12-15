import { createRouter, createWebHashHistory } from 'vue-router'
import { store } from './store.js'

const routes = [
  { path: '/', redirect: () => home() },
  { path: '/login', name: 'login', component: () => import('./views/LoginView.vue'), meta: { public: true } },
  { path: '/search', name: 'search', component: () => import('./views/SearchView.vue'), meta: { role: 'passenger' } },
  { path: '/confirm', name: 'confirm', component: () => import('./views/ConfirmView.vue'), meta: { role: 'passenger' } },
  { path: '/pay/:id', name: 'pay', component: () => import('./views/PayView.vue'), meta: { role: 'passenger' } },
  { path: '/orders', name: 'orders', component: () => import('./views/OrdersView.vue'), meta: { role: 'passenger' } },
  { path: '/rebook/:id', name: 'rebook', component: () => import('./views/RebookView.vue'), meta: { role: 'passenger' } },
  { path: '/waitlist', name: 'waitlist', component: () => import('./views/WaitlistView.vue'), meta: { role: 'passenger' } },
  { path: '/passengers', name: 'passengers', component: () => import('./views/PassengersView.vue'), meta: { role: 'passenger' } },
  { path: '/admin/trains', name: 'admin-trains', component: () => import('./views/AdminTrainsView.vue'), meta: { role: 'admin' } },
  { path: '/admin/train/:no', name: 'admin-train', component: () => import('./views/AdminTrainEditView.vue'), meta: { role: 'admin' } },
  { path: '/admin/orders', name: 'admin-orders', component: () => import('./views/AdminOrdersView.vue'), meta: { role: 'admin' } },
  { path: '/admin/seats', name: 'admin-seats', component: () => import('./views/AdminSeatsView.vue'), meta: { role: 'admin' } },
  { path: '/admin/dashboard', name: 'admin-dashboard', component: () => import('./views/AdminDashboardView.vue'), meta: { role: 'admin' } },
  { path: '/403', name: 'forbidden', component: () => import('./views/ForbiddenView.vue'), meta: { public: true } },
  { path: '/:pathMatch(.*)*', redirect: () => home() }
]

export const router = createRouter({ history: createWebHashHistory(), routes })
const home = () => (store.session?.role === 'admin' ? '/admin/trains' : '/search')

/* 路由守卫：未登录 → 登录页（登录后回原页面）；角色不符 → 403 */
router.beforeEach(to => {
  const s = store.session
  if (to.path === '/login' && s) return s.role === 'admin' ? '/admin/trains' : '/search'
  if (to.meta.public) return true
  if (!s) return { path: '/login', query: { redirect: to.fullPath } }
  if (to.meta.role && to.meta.role !== s.role) return '/403'
  return true
})
