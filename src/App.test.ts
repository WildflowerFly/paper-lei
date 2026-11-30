import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { expect, it } from 'vitest'
import App from './App.vue'

it('announces the application and the local workspace', () => {
  const wrapper = mount(App, { global: { plugins: [createPinia()] } })
  expect(wrapper.get('main').attributes('aria-label')).toBe('PaperLei')
  expect(wrapper.get('.app-toolbar').text()).not.toContain('PaperLei')
  expect(wrapper.get('aside').attributes('aria-label')).toBe('工作区导航')
  expect(wrapper.text()).not.toContain('本地 Markdown 工作台')
  wrapper.unmount()
})
