import { render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { describe, expect, it } from 'vitest';
import App from '../App';
import { store } from '../store';

describe('CommerceCore Frontend', () => {
  it('renders login console, customer registration toggle, and RBAC demo personas', () => {
    render(
      <Provider store={store}>
        <App />
      </Provider>
    );

    expect(screen.getByText(/CommerceCore/i)).toBeInTheDocument();
    expect(screen.getByText(/Sign in to Console/i)).toBeInTheDocument();
    expect(screen.getByText(/Register Customer/i)).toBeInTheDocument();
    expect(screen.getByText(/Apex Vendor Owner/i)).toBeInTheDocument();
    expect(screen.getByText(/Apex Vendor Manager/i)).toBeInTheDocument();
    expect(screen.getByText(/Customer Storefront Buyer/i)).toBeInTheDocument();
  });
});
