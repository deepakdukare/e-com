import { createAsyncThunk, createSlice, PayloadAction } from '@reduxjs/toolkit';
import { apiRequest } from '../api/client';
import { Vendor, Warehouse } from '../types/api';

export type ActiveTab = 'analytics' | 'catalog' | 'inventory' | 'orders' | 'audit';

interface PlatformState {
  vendors: Vendor[];
  warehouses: Warehouse[];
  selectedVendorId: string;
  activeTab: ActiveTab;
  toast: { type: 'success' | 'error'; message: string } | null;
}

const initialState: PlatformState = {
  vendors: [],
  warehouses: [],
  selectedVendorId: 'vend_apex',
  activeTab: 'analytics',
  toast: null,
};

export const fetchVendors = createAsyncThunk('platform/fetchVendors', async () => {
  const res = await apiRequest<{ data: Vendor[] }>('/vendors');
  return res.data;
});

export const fetchWarehouses = createAsyncThunk(
  'platform/fetchWarehouses',
  async (vendorId: string) => {
    const res = await apiRequest<{ data: Warehouse[] }>(`/vendors/${vendorId}/warehouses`);
    return res.data;
  }
);

const platformSlice = createSlice({
  name: 'platform',
  initialState,
  reducers: {
    setSelectedVendorId(state, action: PayloadAction<string>) {
      state.selectedVendorId = action.payload;
    },
    setActiveTab(state, action: PayloadAction<ActiveTab>) {
      state.activeTab = action.payload;
    },
    showToast(
      state,
      action: PayloadAction<{ type: 'success' | 'error'; message: string }>
    ) {
      state.toast = action.payload;
    },
    clearToast(state) {
      state.toast = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchVendors.fulfilled, (state, action) => {
        state.vendors = action.payload;
        if (
          action.payload.length > 0 &&
          !action.payload.some((v) => v.id === state.selectedVendorId)
        ) {
          state.selectedVendorId = action.payload[0].id;
        }
      })
      .addCase(fetchWarehouses.fulfilled, (state, action) => {
        state.warehouses = action.payload;
      });
  },
});

export const { setSelectedVendorId, setActiveTab, showToast, clearToast } =
  platformSlice.actions;
export default platformSlice.reducer;
