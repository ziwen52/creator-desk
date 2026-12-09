import { useState } from 'react'
import { PAGES, type PageId } from './pages'

export function App(): React.JSX.Element {
  const [current, setCurrent] = useState<PageId>('creators')
  const page = PAGES.find((p) => p.id === current) ?? PAGES[0]!
  const Page = page.component

  return (
    <div className="layout">
      <nav className="sidebar" aria-label="主导航">
        <div className="brand">Creator Desk</div>
        {PAGES.map((p) => (
          <button
            key={p.id}
            type="button"
            className={p.id === current ? 'nav-item active' : 'nav-item'}
            aria-current={p.id === current ? 'page' : undefined}
            onClick={() => setCurrent(p.id)}
          >
            {p.label}
          </button>
        ))}
      </nav>
      <main className="content">
        <h1>{page.label}</h1>
        <Page />
      </main>
    </div>
  )
}
