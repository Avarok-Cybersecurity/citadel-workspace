/**
 * `SurfaceChoices` and the two refusals of a choice: a choice is read exactly, a surface name this
 * version does not know is dropped from its choice, and a choice it cannot read is left out (that
 * install then shows every declared surface).
 */
import { describe, expect, it } from 'vitest';
import { readAppsAnswer, type AppsAnswer } from '../apps-answer';

describe('surface choices', () => {
  it('reads each choice', () => {
    expect(readAppsAnswer({ SurfaceChoices: { choices: [{ install_id: 'i1', surfaces: ['node_tab', 'top_bar'] }] } }))
      .toEqual({ kind: 'surface-choices', choices: [{ install_id: 'i1', surfaces: ['node_tab', 'top_bar'] }] });
  });

  it('drops an unknown surface, and a choice it cannot read, keeping the rest', () => {
    const answer: AppsAnswer = readAppsAnswer({ SurfaceChoices: { choices: [
      { install_id: 'i1', surfaces: ['hologram', 'side_panel'] },
      { install_id: 'i2', surfaces: ['hologram'] },
      { install_id: 'i3', surfaces: ['node_tab'], later: 1 },
      { install_id: 'i4', surfaces: ['chat_card'] },
    ] } });
    expect(answer).toEqual({ kind: 'surface-choices', choices: [{ install_id: 'i1', surfaces: ['side_panel'] }, { install_id: 'i4', surfaces: ['chat_card'] }] });
  });

  it('knows the refusals of a choice', () => {
    expect(readAppsAnswer({ Refused: 'NoSurfaceChosen' })).toEqual({ kind: 'refused', refusal: 'NoSurfaceChosen' });
    expect(readAppsAnswer({ Refused: { SurfaceNotDeclared: 'chat_card' } })).toEqual({ kind: 'refused', refusal: { SurfaceNotDeclared: 'chat_card' } });
    expect(readAppsAnswer({ Refused: { SurfaceNotDeclared: 'hologram' } })).toEqual({ kind: 'malformed' });
  });
});
