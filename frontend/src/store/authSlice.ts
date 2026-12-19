import { createAsyncThunk, createSlice, PayloadAction } from '@reduxjs/toolkit';
import { apiRequest, getStoredRefreshToken, setAuthTokens } from '../api/client';
import { AuthUser } from '../types/api';

interface AuthState {
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
}

const storedUserRaw = localStorage.getItem('cc_user');
const initialState: AuthState = {
  user: storedUserRaw ? (JSON.parse(storedUserRaw) as AuthUser) : null,
  loading: false,
  error: null,
};

export const loginUser = createAsyncThunk(
  'auth/login',
  async (creds: { email: string; password: string; mfaCode?: string }) => {
    const data = await apiRequest<{
      accessToken: string;
      refreshToken: string;
      user: AuthUser;
    }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(creds),
    });
    setAuthTokens(data.accessToken, data.refreshToken);
    localStorage.setItem('cc_user', JSON.stringify(data.user));
    return data.user;
  }
);

export const logoutUser = createAsyncThunk('auth/logout', async () => {
  try {
    await apiRequest('/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: getStoredRefreshToken() }),
    });
  } catch {
    // ignore logout error
  }
  setAuthTokens(null, null);
  localStorage.removeItem('cc_user');
});

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    clearAuthError(state) {
      state.error = null;
    },
    setUser(state, action: PayloadAction<AuthUser | null>) {
      state.user = action.payload;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(loginUser.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(loginUser.fulfilled, (state, action) => {
        state.loading = false;
        state.user = action.payload;
      })
      .addCase(loginUser.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message || 'Authentication failed';
      })
      .addCase(logoutUser.fulfilled, (state) => {
        state.user = null;
      });
  },
});

export const { clearAuthError, setUser } = authSlice.actions;
export default authSlice.reducer;
