import { render, screen } from '@testing-library/react';

import { useInertRef } from './useInertRef';

function Region({ inert }: { inert: boolean }) {
  const ref = useInertRef<HTMLDivElement>(inert);
  return <div data-testid="region" ref={ref} />;
}

describe('useInertRef', () => {
  it('sets the inert attribute when inert is true', () => {
    render(<Region inert={true} />);
    expect(screen.getByTestId('region')).toHaveAttribute('inert');
  });

  it('does not set the inert attribute when inert is false', () => {
    render(<Region inert={false} />);
    expect(screen.getByTestId('region')).not.toHaveAttribute('inert');
  });

  it('follows changes to the inert flag', () => {
    const { rerender } = render(<Region inert={true} />);
    rerender(<Region inert={false} />);
    expect(screen.getByTestId('region')).not.toHaveAttribute('inert');
    rerender(<Region inert={true} />);
    expect(screen.getByTestId('region')).toHaveAttribute('inert');
  });
});
