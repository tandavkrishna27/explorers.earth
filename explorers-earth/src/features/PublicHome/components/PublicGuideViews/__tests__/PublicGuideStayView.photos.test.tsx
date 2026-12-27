import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import PublicGuideStayView from '../PublicGuideStayView';
const place = (id: string) => ({ id, place_id: 'same-provider', name: id, formatted_address: 'Fixture street', photos: [{ id, documentId: id, url: `/fixture/${id}`, fileName: id, width: 800, height: 600, aspectRatio: '4:3' }] });
const section = (accommodations: unknown[]) => ({ documentId: 'day-one', Sequence: 1, Title: 'Day one', Stay: { accommodations }, Recommendation_Activity: { activities: [] } });
describe('PublicGuideStayView entry photos', () => {
  it.each(['overview', 'day-1'])('renders stay only own photos in overview and selected day', selectedDay => {
    render(<PublicGuideStayView sections={[section([place('stay-own')])]} guide={{}} selectedDay={selectedDay} />);
    screen.getAllByRole('img', { name: 'stay-own' }).forEach(image => expect(image).toHaveAttribute('src', '/fixture/stay-own'));
  });
  it.each(['overview', 'day-1'])('keeps repeated provider stays distinct after removal in %s', selectedDay => {
    const first = place('stay-first');
    const second = place('stay-second');
    const { rerender } = render(<PublicGuideStayView sections={[section([first, second])]} guide={{}} selectedDay={selectedDay} />);
    expect(screen.getByRole('img', { name: 'stay-first' })).toHaveAttribute('src', '/fixture/stay-first');
    const retainedImage = screen.getByRole('img', { name: 'stay-second' });
    expect(retainedImage).toHaveAttribute('src', '/fixture/stay-second');

    rerender(<PublicGuideStayView sections={[section([second])]} guide={{}} selectedDay={selectedDay} />);
    expect(screen.queryByRole('img', { name: 'stay-first' })).toBeNull();
    expect(screen.getByRole('img', { name: 'stay-second' })).toBe(retainedImage);
  });
  it.each(['overview', 'day-1'])('shows the checkout beside only the projected stay in %s', selectedDay => {
    const first=place('stay-first');
    const second=place('stay-second');
    const data={...section([first,second]),Stay_Checkouts:[{localId:second.id,sequence:3},{localId:first.id,sequence:0}]};
    render(<PublicGuideStayView sections={[data]} guide={{}} selectedDay={selectedDay}/>);
    const checkout=screen.getByText('Check out Day 3');
    expect(checkout.parentElement).toHaveTextContent('stay-second');
    expect(checkout.parentElement).not.toHaveTextContent('stay-first');
    expect(screen.queryByText('Check out Day 0')).not.toBeInTheDocument();
  });
});
