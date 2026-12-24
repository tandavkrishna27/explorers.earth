import { render, screen } from '@testing-library/react';
import type { HTMLAttributes, ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import DayNavigationView from '../DayNavigationView';

vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children?: ReactNode }) => children,
  motion: {
    div: ({ initial: _initial, animate: _animate, exit: _exit, transition: _transition, whileHover: _whileHover, ...props }: HTMLAttributes<HTMLDivElement> & Record<string, unknown>) => <div {...props} />,
  },
}));

const place = (id: string, name: string, lat: number) => ({ id: `day-${id}`, place_id: `g-${id}`, name, geometry: { location: { lat, lng: 77.5946 } } });

// UAT GDE-X05: the public guide showed travel only when a saved segment matched by Google id,
// but the form saves segments under the day-place id, so it never did.
it('shows travel time between consecutive places from a segment saved by the form', () => {
  render(<DayNavigationView guide={{}} selectedDay="day-1" sections={[{ Sequence: 1, Title: 'Day 1',
    Timeline: { morning: [place('a', 'Fort', 12.9716), place('b', 'Market', 12.9816)], afternoon: [], evening: [] },
    Transport: { segments: [{ fromPlaceId: 'day-a', toPlaceId: 'day-b', mode: 'walk', distanceKm: 1.1, estimatedMinutes: 13 }] } }]} />);
  expect(screen.getByText('1.1 km')).toBeInTheDocument();
  expect(screen.getByText('13 min')).toBeInTheDocument();
});

it('estimates travel time when no segment was saved', () => {
  render(<DayNavigationView guide={{}} selectedDay="day-1" sections={[{ Sequence: 1, Title: 'Day 1',
    Timeline: { morning: [place('a', 'Fort', 12.9716), place('b', 'Market', 12.9816)], afternoon: [], evening: [] } }]} />);
  expect(screen.getByText('1.1 km')).toBeInTheDocument();
});

it('matches a saved connector by visit local IDs even when both visits share a provider ID', () => {
  const first={...place('first','First visit',12.9716),localId:'visit-first',place_id:'same-provider'};
  const second={...place('second','Return visit',12.9816),localId:'visit-return',place_id:'same-provider'};
  render(<DayNavigationView guide={{}} selectedDay="day-1" sections={[{Sequence:1,Title:'Repeat visit',
    Timeline:{morning:[first,second],afternoon:[],evening:[]},
    Transport:{segments:[{fromLocalId:'visit-first',toLocalId:'visit-return',mode:'walk',distanceKm:2.4,estimatedMinutes:28}]},
  }]} />);
  expect(screen.getByText('2.4 km')).toBeInTheDocument();
  expect(screen.getByText('28 min')).toBeInTheDocument();
});

it('does not infer journey distances when public Transport is hidden', () => {
  render(<DayNavigationView transportVisible={false} guide={{}} selectedDay="day-1" sections={[{Sequence:1,Title:'Hidden route',
    Timeline:{morning:[place('a','Fort',12.9716),place('b','Market',12.9816)],afternoon:[],evening:[]},
  }]} />);
  expect(screen.queryByText('1.1 km')).not.toBeInTheDocument();
  expect(screen.queryByText(/min$/)).not.toBeInTheDocument();
});

it('renders ordered v3 connectors only between consecutive visible place visits', () => {
  const section={Sequence:1,Title:'Ordered route',Plan_Items:[
    {kind:'place',localId:'visit-first',timeLabel:'morning',place:{localId:'visit-first',placeId:'same-provider',name:'First visit',geometry:{location:{lat:12.9716,lng:77.59}}}},
    {kind:'note',localId:'note',timeLabel:null,text:'Pause here'},
    {kind:'place',localId:'visit-return',timeLabel:'afternoon',place:{localId:'visit-return',placeId:'same-provider',name:'Return visit',geometry:{location:{lat:12.9816,lng:77.59}}}},
  ],Transport:{segments:[{fromLocalId:'visit-first',toLocalId:'visit-return',mode:'walk',distanceKm:2.4,estimatedMinutes:28}]}};
  const {rerender}=render(<DayNavigationView guide={{}} selectedDay="day-1" sections={[section]} />);
  expect(screen.getByText('2.4 km • 28 min')).toBeInTheDocument();
  rerender(<DayNavigationView guide={{}} selectedDay="day-1" transportVisible={false} sections={[section]} />);
  expect(screen.queryByText('2.4 km • 28 min')).not.toBeInTheDocument();
});
