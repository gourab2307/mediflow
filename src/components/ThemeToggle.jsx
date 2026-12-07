
import { Moon, Sun } from 'lucide-react'
import { useTheme } from '../context/ThemeContext.jsx'

function ThemeToggle() {
  const { theme, toggleTheme } = useTheme()

  const isDark = theme === 'dark'

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={`Switch to ${isDark ? 'light' : 'dark'} mode`}
      title={`Switch to ${isDark ? 'light' : 'dark'} mode`}
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl border border-mf-border bg-mf-surface text-mf-accent transition-colors duration-200 hover:border-mf-accent-line hover:bg-mf-accent-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mf-accent"
    >
      {isDark ? (
        <Sun size={20} aria-hidden="true" />
      ) : (
        <Moon size={20} aria-hidden="true" />
      )}
    </button>
  )
}

export default ThemeToggle
