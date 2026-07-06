import type { VantageApi } from './index'

declare global {
  interface Window {
    vantage: VantageApi
  }
}

export {}
