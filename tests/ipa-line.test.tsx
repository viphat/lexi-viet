import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IpaLine } from '../entrypoints/dashboard/IpaLine';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('IpaLine', () => {
  it('renders nothing when there is no transcription', () => {
    const { container } = render(<IpaLine ipa={[]} components={[]} source="dictionary" />);

    expect(container.querySelector('.ipa-line')).toBeNull();
  });

  it('labels a US and a UK transcription', () => {
    const { container } = render(
      <IpaLine
        ipa={[{ label: 'US', value: '/wɝd/' }, { label: 'UK', value: '/wɜːd/' }]}
        components={[]}
        source="dictionary"
      />,
    );

    const line = container.querySelector('.ipa-line');
    expect(line?.textContent).toContain('US');
    expect(line?.textContent).toContain('/wɝd/');
    expect(line?.textContent).toContain('UK');
    expect(line?.textContent).toContain('/wɜːd/');
  });

  it('omits the label for a General transcription', () => {
    const { container } = render(
      <IpaLine ipa={[{ label: 'General', value: '/wɜːd/' }]} components={[]} source="dictionary" />,
    );

    expect(container.querySelector('.ipa-line')?.textContent).toBe('/wɜːd/');
    expect(container.querySelector('.ipa-label')).toBeNull();
  });

  it('names the language of every value so a screen reader does not read it as English', () => {
    const { container } = render(
      <IpaLine ipa={[{ label: 'US', value: '/wɝd/' }]} components={[]} source="dictionary" />,
    );

    expect(container.querySelector('.ipa-value')?.getAttribute('lang')).toBe('en-fonipa');
  });

  it('pairs each component word with its transcription in reading order', () => {
    const { container } = render(
      <IpaLine
        ipa={[]}
        components={[
          { query: 'take', ipa: [{ label: 'US', value: '/teɪk/' }] },
          { query: 'account', ipa: [{ label: 'US', value: '/əˈkaʊnt/' }] },
        ]}
        source="dictionary"
      />,
    );

    const chips = [...container.querySelectorAll('.ipa-chip')].map((chip) => chip.textContent);
    expect(chips).toEqual(['take/teɪk/', 'account/əˈkaʊnt/']);
  });

  it('renders a repeated component word twice, in reading order, with no duplicate-key warning', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { container } = render(
      <IpaLine
        ipa={[]}
        components={[
          { query: 'day', ipa: [{ label: 'US', value: '/deɪ/' }] },
          { query: 'by', ipa: [{ label: 'US', value: '/baɪ/' }] },
          { query: 'day', ipa: [{ label: 'US', value: '/deɪ/' }] },
        ]}
        source="dictionary"
      />,
    );

    const chips = [...container.querySelectorAll('.ipa-chip')].map((chip) => chip.textContent);
    expect(chips).toEqual(['day/deɪ/', 'by/baɪ/', 'day/deɪ/']);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('marks an AI transcription as not coming from the dictionary', () => {
    render(
      <IpaLine ipa={[{ label: 'General', value: '/wɜːd/' }]} components={[]} source="ai" />,
    );

    const marker = screen.getByRole('note', {
      name: 'Pronunciation from an AI annotation, not the dictionary',
    });
    expect(marker.textContent).toBe('AI');
  });

  it('adds no marker for a dictionary transcription', () => {
    render(
      <IpaLine ipa={[{ label: 'General', value: '/wɜːd/' }]} components={[]} source="dictionary" />,
    );

    expect(screen.queryByRole('note')).toBeNull();
  });

  it('renders a hostile value as text', () => {
    const { container } = render(
      <IpaLine
        ipa={[{ label: 'General', value: '<img src=x onerror=alert(1)>' }]}
        components={[]}
        source="dictionary"
      />,
    );

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.ipa-value')?.textContent)
      .toBe('<img src=x onerror=alert(1)>');
  });
});
