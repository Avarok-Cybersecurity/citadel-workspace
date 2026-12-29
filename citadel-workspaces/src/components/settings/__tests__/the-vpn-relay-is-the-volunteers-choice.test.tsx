/**
 * Settings → Volunteer in a build with VPN (10 §10.8): "VPN relay" under Volunteer Mode, off
 * unless turned on and disabled while Volunteer Mode is off, and the VPN pair of limits, each
 * Unlimited or a value. Both change the one volunteer settings record (mode.vpn_relay,
 * mode.vpn_limits) and nothing else in it. Rendered directly with the settings the agent holds:
 * the page mounts them only where the agent's greeting has VPN.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { VolunteerSettings } from 'citadel-internal-service-wasm-client';
import { VolunteerVpnRelayRow } from '../volunteer/VolunteerVpnRelayRow';
import { VolunteerVpnLimits } from '../volunteer/VolunteerVpnLimits';
import { UNCHOSEN } from './fake-volunteer-agent';

const VOLUNTEERING: VolunteerSettings = { ...UNCHOSEN, mode: { ...UNCHOSEN.mode, enabled: true } };

describe('the VPN relay row', () => {
  it('is off and disabled until Volunteer Mode is on, and says so', () => {
    render(<VolunteerVpnRelayRow on={false} volunteering={false} saving={false} onChange={vi.fn<(on: boolean) => void>()} />);
    expect(screen.getByRole('switch', { name: 'VPN relay' })).toBeDisabled();
    expect(screen.getByText('Turn on Volunteer Mode first.')).toBeInTheDocument();
  });

  it('turns on for a volunteer, saying what it carries', () => {
    const onChange = vi.fn<(on: boolean) => void>();
    render(<VolunteerVpnRelayRow on={false} volunteering saving={false} onChange={onChange} />);
    expect(screen.getByText(/does not leave from your connection/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: 'VPN relay' }));
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe("the VPN pair of limits", () => {
  it('starts Unlimited, and saves a chosen value in kbit/s with the rest of the record untouched', () => {
    const onChange = vi.fn<(next: VolunteerSettings) => void>();
    render(<VolunteerVpnLimits settings={VOLUNTEERING} canVolunteer saving={false} onChange={onChange} />);
    expect(screen.getByLabelText('VPN traffic: in all')).toHaveValue('unlimited');
    expect(screen.getByLabelText('for any one person')).toHaveValue('unlimited');
    fireEvent.change(screen.getByLabelText('for any one person'), { target: { value: 'at-most' } });
    fireEvent.change(screen.getByLabelText('for any one person, Mbit/s'), { target: { value: '2.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save VPN limits' }));
    expect(onChange).toHaveBeenCalledWith({ ...VOLUNTEERING, mode: { ...VOLUNTEERING.mode, vpn_limits: { bandwidth_kbps: { total: 'Unlimited', per_peer: { AtMost: 2_500 } } } } });
  });

  it('a blank value is never sent: it is said beside its field', () => {
    const onChange = vi.fn<(next: VolunteerSettings) => void>();
    render(<VolunteerVpnLimits settings={VOLUNTEERING} canVolunteer saving={false} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('VPN traffic: in all'), { target: { value: 'at-most' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save VPN limits' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText('Enter a speed above 0 Mbit/s.')).toBeInTheDocument();
    expect(screen.getByLabelText('VPN traffic: in all, Mbit/s')).toHaveAttribute('aria-invalid', 'true');
  });
});
