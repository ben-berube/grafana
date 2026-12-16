import { render, screen } from '@testing-library/react';

import { useInertRef } from './useInertRef';

function Region({ inert }: { inert: boolean }) {
  const ref = useInertRef<HTMLDivElement>(inert);
  return (
    <div ref={ref} data-testid="region">
      <button>Inside</button>
    </div>
  );
}

describe('useInertRef', () => {
  it('sets the inert attribute when inert is true', () => {
    render(<Region inert />);

    expect(screen.getByTestId('region')).toHaveAttribute('inert');
  });

  it('does not set the inert attribute when inert is false', () => {
    render(<Region inert={false} />);

    expect(screen.getByTestId('region')).not.toHaveAttribute('inert');
  });

  it('adds and removes the attribute when the value changes', () => {
    const { rerender } = render(<Region inert={false} />);
    const region = screen.getByTestId('region');

    rerender(<Region inert />);
    expect(region).toHaveAttribute('inert');

    rerender(<Region inert={false} />);
    expect(region).not.toHaveAttribute('inert');
  });
});
