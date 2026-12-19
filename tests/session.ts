import { randomUUID } from 'node:crypto'

export async function ownerSession(base: string) {
  const response = await fetch(base+'/auth/setup',{
    method:'POST', headers:{'X-Dharti':'1','Content-Type':'application/json'},
    body:JSON.stringify({name:'Desk A',login:'owner@example.test',password:randomUUID()})
  })
  if (!response.ok) throw Error(await response.text())
  const cookie = response.headers.get('set-cookie')!.split(';')[0]
  return (url:string,init?:RequestInit) => {
    const headers = new Headers(init?.headers)
    headers.set('cookie',cookie)
    headers.set('X-Dharti','1')
    return fetch(url,{...init,headers})
  }
}
