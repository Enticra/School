import { registerRootComponent } from 'expo';

// The background location task must be defined before anything else runs, so Android can wake the
// app to deliver locations even when its screen was closed.
import './src/locationTask';
import App from './App';

registerRootComponent(App);
