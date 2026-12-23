export type PlaceSearchResult = { id: string; name: string; address: string; lat: number | null; lng: number | null; mapProvider: 'NAVER' }
export interface PlaceSearch { search(query: string): Promise<PlaceSearchResult[]> }
export type PlaceSearchEnv = { PLACE_SEARCH_MODE?: string; NAVER_CLIENT_ID?: string; NAVER_CLIENT_SECRET?: string; fetch?: typeof fetch }
export class MockPlaceSearch implements PlaceSearch {
  async search(query: string): Promise<PlaceSearchResult[]> { return [{ id:'mock-seoul-station',name:`${query} 샘플 장소`,address:'서울특별시 중구 세종대로 2',lat:37.5547,lng:126.9707,mapProvider:'NAVER' }] }
}
export class NaverPlaceSearch implements PlaceSearch {
  constructor(private env: PlaceSearchEnv) {}
  async search(query: string): Promise<PlaceSearchResult[]> {
    if (!this.env.NAVER_CLIENT_ID || !this.env.NAVER_CLIENT_SECRET) throw new Error('Naver search credentials are not configured')
    const url = new URL('https://openapi.naver.com/v1/search/local.json'); url.searchParams.set('query',query); url.searchParams.set('display','10')
    const response = await (this.env.fetch ?? fetch)(url,{headers:{'X-Naver-Client-Id':this.env.NAVER_CLIENT_ID,'X-Naver-Client-Secret':this.env.NAVER_CLIENT_SECRET}})
    if (!response.ok) throw new Error(`Naver search failed (${response.status})`)
    const payload = await response.json() as { items?: { title:string; link:string; address:string; roadAddress:string; mapx:string; mapy:string }[] }
    return (payload.items??[]).map((item,index)=>({id:item.link||`naver-${index}`,name:item.title.replace(/<[^>]+>/g,''),address:item.roadAddress||item.address,lat:item.mapy?Number(item.mapy)/1e7:null,lng:item.mapx?Number(item.mapx)/1e7:null,mapProvider:'NAVER'}))
  }
}
export function createPlaceSearch(env: PlaceSearchEnv): PlaceSearch { return env.PLACE_SEARCH_MODE === 'mock' ? new MockPlaceSearch() : new NaverPlaceSearch(env) }
