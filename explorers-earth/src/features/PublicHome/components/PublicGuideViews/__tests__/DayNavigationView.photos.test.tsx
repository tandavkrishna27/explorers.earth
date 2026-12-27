import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import DayNavigationView from '../DayNavigationView';
import userEvent from '@testing-library/user-event';

const photo = (id: string) => ({ id, documentId: id, url: `/fixture/${id}`, fileName: id, width: 800, height: 600, aspectRatio: '4:3' });
const place = (id: string, photos = [photo(id)]) => ({ id, place_id: 'same-provider', name: id, formatted_address: 'Fixture street', photos });
const section = (morning: unknown[], activities: unknown[] = []) => ({ documentId: 'day-one', Sequence: 1, Title: 'Day one', Timeline: { morning, afternoon: [], evening: [] }, Recommendation_Activity: { activities } });
describe('DayNavigationView entry photos', () => {
  it.each(['overview', 'day-1'])('renders timeline only own photos in overview and selected day', selectedDay => {
    render(<DayNavigationView sections={[section([place('timeline-own')])]} guide={{}} selectedDay={selectedDay} />);
    const images = screen.getAllByRole('img', { name: 'timeline-own' });
    expect(images.length).toBeGreaterThan(0); images.forEach(image => expect(image).toHaveAttribute('src', '/fixture/timeline-own'));
  });
  it.each(['overview','day-1'])('opens Place by keyboard and restores the exact %s card',async selectedDay=>{
    const user=userEvent.setup();
    render(<DayNavigationView sections={[section([place('Harbor')])]} guide={{}} selectedDay={selectedDay}/>);
    const card=screen.getByRole('button',{name:'View details for Harbor'});
    card.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('dialog',{name:'Harbor'})).toBeVisible();
    await user.keyboard('{Escape}');
    await waitFor(()=>expect(card).toHaveFocus());
  });
  it.each(['overview','day-1'])('opens and returns to the exact versioned visit in %s',async selectedDay=>{
    const user=userEvent.setup();
    const mediaId='26be9d3c-1e2e-4ab6-99ea-fbc5cedc24e3';
    const visit=(localId:string,name:string)=>({
      kind:'place',localId,timeLabel:null,
      place:{localId,placeId:'same-provider',name,formattedAddress:'Fixture street',geometry:null,types:[],tips:null,
        photos:[{mediaId,fileName:'harbor.jpg',width:800,height:600,aspectRatio:'4:3'}],priceLevel:null,priceRange:null,
        source:'manual',verified:false},
    });
    const day={...section([]),Plan_Items:[visit('morning','Harbor'),visit('return','Harbor return'),
      {kind:'note',localId:'note',text:'Pack water'}]};
    render(<DayNavigationView sections={[day]} guide={{}} selectedDay={selectedDay}/>);
    const first=screen.getByRole('button',{name:'View details for Harbor',exact:true});
    const second=screen.getByRole('button',{name:'View details for Harbor return',exact:true});
    expect(second).toHaveTextContent('Fixture street');
    expect(second.querySelector('img')).toHaveAttribute('src','/api/explorers/v1/media/'+mediaId+'/content');
    expect(screen.queryByRole('button',{name:/Pack water/})).toBeNull();
    first.focus();
    await user.tab();
    expect(second).toHaveFocus();
    await user.keyboard('{Enter}');
    const dialog=await screen.findByRole('dialog',{name:'Harbor return'});
    expect(dialog.closest('[data-modal-portal]')?.parentElement).toBe(document.body);
    await user.click(screen.getByRole('button',{name:'Close',exact:true}));
    await waitFor(()=>expect(second).toHaveFocus());
  });
  it('prefers direct timeline photos while preserving legacy activity fallback', () => {
    render(<DayNavigationView sections={[section([place('direct'), place('empty', [])], [place('old'), place('last', [photo('fallback'), photo('second')])])]} guide={{}} selectedDay="day-1" />);
    screen.getAllByRole('img', { name: 'direct' }).forEach(image => expect(image).toHaveAttribute('src', '/fixture/direct'));
    screen.getAllByRole('img', { name: 'empty' }).forEach(image => expect(image).toHaveAttribute('src', '/fixture/fallback'));
  });
});
