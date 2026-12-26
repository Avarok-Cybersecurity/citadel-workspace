import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StagingBanner } from '../StagingBanner';
import type { MetaSource } from '@/lib/deployment/page-meta';

const page = (deployment: string | undefined): MetaSource =>
  new DOMParser().parseFromString(
    deployment === undefined ? '<head></head>' : `<head><meta name="citadel-deployment" content="${deployment}"></head>`,
    'text/html',
  );

describe('the staging banner', () => {
  it('shows on staging', () => {
    render(<StagingBanner page={page('staging')} />);
    expect(screen.getByTestId('staging-banner')).toHaveTextContent('Staging');
    expect(screen.getByRole('status')).toBe(screen.getByTestId('staging-banner'));
  });
  it('does not show on production, nor off the hosted Worker', () => {
    for (const deployment of ['production', '', undefined]) {
      const { unmount } = render(<StagingBanner page={page(deployment)} />);
      expect(screen.queryByTestId('staging-banner'), String(deployment)).toBeNull();
      unmount();
    }
  });
});
