import * as SecureStore from 'expo-secure-store';

const TOKEN = 'enticra.school.token';

/** The sign-in token, kept in the phone's secure storage (Keychain / Android Keystore). */
export const token = {
  get: () => SecureStore.getItemAsync(TOKEN),
  set: (t: string) => SecureStore.setItemAsync(TOKEN, t),
  clear: () => SecureStore.deleteItemAsync(TOKEN),
};
