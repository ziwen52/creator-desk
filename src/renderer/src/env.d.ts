/// <reference types="vite/client" />
import type { CreatorDeskApi } from '../../preload/api'

declare global {
  interface Window {
    api: CreatorDeskApi
  }
}
