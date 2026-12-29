import { createRoot } from 'react-dom/client';
import '@fontsource-variable/fraunces';
import '@fontsource-variable/fraunces/wght-italic.css';
import '@fontsource-variable/manrope';
import '@fontsource-variable/nunito';
import App from './App';
import './styles.css';
import './theme-menu.css';
import './theme-world.css';

createRoot(document.getElementById('root')!).render(<App />);
