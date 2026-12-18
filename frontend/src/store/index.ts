import { configureStore } from '@reduxjs/toolkit';
import authReducer from './authSlice';
import platformReducer from './platformSlice';

export const store = configureStore({
  reducer: {
    auth: authReducer,
    platform: platformReducer,
  },
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
