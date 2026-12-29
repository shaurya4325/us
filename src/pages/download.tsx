import { createRoot } from 'react-dom/client';
import '@fontsource-variable/nunito';
import DownloadQR from './DownloadQR';
import '../styles.css';
import '../theme-menu.css';
import '../theme-world.css';

createRoot(document.getElementById('root')!).render(<DownloadQR />);
