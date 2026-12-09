import { createRoot } from 'react-dom/client'
import { DesktopLyrics } from './DesktopLyrics'
import './lyrics.css'

createRoot(document.getElementById('lyrics-root')!).render(<DesktopLyrics />)
