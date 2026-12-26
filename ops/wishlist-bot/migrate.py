#!/usr/bin/env python3
"""Narrow offline n8n migration; never reads Telegram credentials or prints secrets."""
import argparse,copy,datetime,json,os,sqlite3,subprocess,uuid
from pathlib import Path
ROOT=Path(__file__).parent
WF='FvZTvVva9VmqMRQP'
DB=Path('/var/lib/docker/volumes/n8n_data/_data/database.sqlite')
NAMES=['Classify Wishlist Message','Is Wishlist Message?','Wishlist Has Photo?','Wishlist Download Photo','Prepare Wishlist Payload','Publish Telegram Wish','Confirm Wishlist Result']
def require(condition,message):
 if not condition:raise RuntimeError(message)
def transform(nodes,connections,credential_id):
 nodes=copy.deepcopy(nodes);connections=copy.deepcopy(connections);byname={n['name']:n for n in nodes}
 require(not any(name in byname for name in NAMES),'Wishlist migration already applied')
 expected={'main':[[{'node':'Has Photo?','type':'main','index':0}]]}
 require(connections.get('Build Telegram Context')==expected,'Unexpected context route; refusing overwrite')
 require('Remember Browka Reply' in byname and 'Download Telegram Photo' in byname,'Required nodes missing')
 position=byname['Build Telegram Context'].get('position',[0,0]);x,y=position
 def node(name,kind,params,offset,**extra):return {'name':name,'id':str(uuid.uuid4()),'type':'n8n-nodes-base.'+kind,'typeVersion':2 if kind in ['code','if'] else 4.2 if kind=='httpRequest' else 1.2,'position':[x+offset,y-300],'parameters':params,**extra}
 def condition(expr):return {'conditions':{'options':{'caseSensitive':True,'leftValue':'','typeValidation':'strict','version':2},'conditions':[{'id':str(uuid.uuid4()),'leftValue':expr,'rightValue':True,'operator':{'type':'boolean','operation':'true','singleValue':True}}],'combinator':'and'},'options':{}}
 classifier=(ROOT/'routing.cjs').read_text()+"\nreturn $input.all().map((item,i)=>({...item,json:{...item.json,wishlistRoute:classify(item.json.message)},pairedItem:{item:i}}));\n"
 photo=copy.deepcopy(byname['Download Telegram Photo']);photo.update(name=NAMES[3],id=str(uuid.uuid4()),position=[x+800,y-450],onError='continueRegularOutput');photo['parameters']['fileId']="={{ $('Classify Wishlist Message').first().json.wishlistRoute.photoId }}"
 reply="={{ ({created:'Added to your wishlist 🎁\\nhttps://sabrinababakulova.uz/wishlist',duplicate:'This message was already received. No duplicate was added. If a photo is pending, send or resend its text and HTTPS shop link.',pending:'Photo saved. Now send the gift name/details and its HTTPS shop link (within 24 hours).', 'needs-photo':'Send a gift photo first, then its name/details and HTTPS shop link — or put the text and link in the photo caption. If your photo is still downloading, wait for its confirmation and resend this same text/link.'})[$json.status] || 'I couldn’t save that wish. Use a photo and a valid HTTPS shop link, then try again. Nothing was confirmed as saved.' }}"
 nodes.extend([
 node(NAMES[0],'code',{'mode':'runOnceForAllItems','jsCode':classifier},200),
 node(NAMES[1],'if',condition('={{ $json.wishlistRoute.candidate }}'),400),
 node(NAMES[2],'if',condition('={{ Boolean($json.wishlistRoute.photoId) }}'),600),photo,
 node(NAMES[4],'code',{'mode':'runOnceForAllItems','jsCode':(ROOT/'payload-node.txt').read_text()},1000,onError='continueRegularOutput'),
 node(NAMES[5],'httpRequest',{'method':'POST','url':'http://127.0.0.1:3086/internal/telegram','authentication':'genericCredentialType','genericAuthType':'httpHeaderAuth','sendBody':True,'specifyBody':'json','jsonBody':'={{ JSON.stringify($json) }}','options':{'timeout':15000,'response':{'response':{'neverError':True,'responseFormat':'json'}}}},1200,credentials={'httpHeaderAuth':{'id':credential_id,'name':'Wishlist ingestion (local only)'}},onError='continueRegularOutput',retryOnFail=True,maxTries=3,waitBetweenTries=1000),
 node(NAMES[6],'telegram',{'chatId':"={{ $('Telegram Trigger').first().json.message.chat.id }}",'text':reply,'additionalFields':{'disable_web_page_preview':True}},1400,credentials=copy.deepcopy(photo['credentials']),retryOnFail=True,maxTries=3,waitBetweenTries=1000)
 ])
 def edge(target):return {'node':target,'type':'main','index':0}
 connections['Build Telegram Context']={'main':[[edge(NAMES[0])]]}
 connections[NAMES[0]]={'main':[[edge(NAMES[1])]]}
 connections[NAMES[1]]={'main':[[edge(NAMES[2])],expected['main'][0]]}
 connections[NAMES[2]]={'main':[[edge(NAMES[3])],[edge(NAMES[4])]]}
 for a,b in [(NAMES[3],NAMES[4]),(NAMES[4],NAMES[5]),(NAMES[5],NAMES[6]),(NAMES[6],'Remember Browka Reply')]:connections[a]={'main':[[edge(b)]]}
 return nodes,connections

def verify_saved(c,credential,project,av,dv,an,ac,dn,dc):
 row=c.execute('SELECT * FROM workflow_entity WHERE id=?',(WF,)).fetchone()
 require(row is not None and row['versionId']==dv and row['activeVersionId']==av,'Workflow pointers differ')
 require(json.loads(row['nodes'])==dn and json.loads(row['connections'])==dc,'Draft graph differs')
 for version,nodes,connections in [(av,an,ac),(dv,dn,dc)]:
  h=c.execute('SELECT nodes,connections FROM workflow_history WHERE versionId=?',(version,)).fetchone()
  require(h is not None and json.loads(h[0])==nodes and json.loads(h[1])==connections,'History graph differs')
 published=c.execute('SELECT publishedVersionId FROM workflow_published_version WHERE workflowId=?',(WF,)).fetchone()
 require(published is not None and published[0]==av,'Published pointer differs')
 cred=c.execute('SELECT data FROM credentials_entity WHERE id=?',(credential['id'],)).fetchone()
 require(cred is not None and cred[0]==credential['data'],'Encrypted credential differs')
 share=c.execute('SELECT projectId,role FROM shared_credentials WHERE credentialsId=?',(credential['id'],)).fetchall()
 require([tuple(r) for r in share]==[(project,'credential:owner')],'Credential sharing differs')

def main():
 p=argparse.ArgumentParser();p.add_argument('--apply',action='store_true');p.add_argument('--credential-file',type=Path,required=True);p.add_argument('--receipt-dir',type=Path,required=True);args=p.parse_args()
 # Credential file holds encrypted n8n data, never a plaintext token.
 credential=json.loads(args.credential_file.read_text());require(set(credential)=={'id','data'},'Invalid encrypted credential envelope')
 if args.apply:
  require(subprocess.check_output(['docker','inspect','n8n','--format','{{.State.Running}}'],text=True).strip()=='false','Stop n8n before DB changes')
  require(args.receipt_dir.exists() and (args.receipt_dir.stat().st_mode&0o077)==0,'Private receipt dir required')
 c=sqlite3.connect(str(DB) if args.apply else 'file:'+str(DB)+'?mode=ro',uri=not args.apply);c.row_factory=sqlite3.Row
 row=c.execute('SELECT * FROM workflow_entity WHERE id=?',(WF,)).fetchone();require(row is not None and row['active'],'Active workflow missing')
 active=c.execute('SELECT * FROM workflow_history WHERE versionId=?',(row['activeVersionId'],)).fetchone();require(active is not None,'Missing published history')
 require(c.execute('SELECT publishedVersionId FROM workflow_published_version WHERE workflowId=?',(WF,)).fetchone()[0]==row['activeVersionId'],'Published version mismatch')
 require(not c.execute("SELECT 1 FROM execution_entity WHERE status IN ('new','running')").fetchone(),'Wait for in-flight executions')
 require(not c.execute('SELECT 1 FROM credentials_entity WHERE id=?',(credential['id'],)).fetchone(),'Credential ID already exists')
 dn,dc=transform(json.loads(row['nodes']),json.loads(row['connections']),credential['id']);an,ac=transform(json.loads(active['nodes']),json.loads(active['connections']),credential['id'])
 summary={'mode':'apply' if args.apply else 'dry-run','workflow':WF,'new_nodes':NAMES,'draft_differences_preserved':dn!=an}
 if not args.apply:print(json.dumps(summary));return
 backup=args.receipt_dir/'n8n-before.sqlite';require(not backup.exists(),'Backup already exists')
 b=sqlite3.connect(backup);c.backup(b);b.close();os.chmod(backup,0o600)
 now=datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%d %H:%M:%S.%f')[:-3]
 av,dv=str(uuid.uuid4()),str(uuid.uuid4())
 project=c.execute('SELECT projectId FROM shared_credentials WHERE credentialsId=?',('0w7jaWi0ukrL1F7O',)).fetchone();require(project is not None,'Telegram project missing')
 c.execute('PRAGMA foreign_keys=ON');c.execute('BEGIN IMMEDIATE')
 try:
  c.execute('INSERT INTO credentials_entity(id,name,data,type,createdAt,updatedAt) VALUES(?,?,?,?,?,?)',(credential['id'],'Wishlist ingestion (local only)',credential['data'],'httpHeaderAuth',now,now))
  c.execute('INSERT INTO shared_credentials(credentialsId,projectId,role,createdAt,updatedAt) VALUES(?,?,?,?,?)',(credential['id'],project[0],'credential:owner',now,now))
  for v,n,co,autosaved in [(av,an,ac,False),(dv,dn,dc,True)]:c.execute('INSERT INTO workflow_history(versionId,workflowId,authors,createdAt,updatedAt,nodes,connections,name,autosaved,description) VALUES(?,?,?,?,?,?,?,?,?,?)',(v,WF,'Hermes Agent',now,now,json.dumps(n,ensure_ascii=False),json.dumps(co),row['name'],autosaved,row['description']))
  c.execute('UPDATE workflow_entity SET nodes=?,connections=?,versionId=?,activeVersionId=?,versionCounter=versionCounter+1,updatedAt=? WHERE id=?',(json.dumps(dn,ensure_ascii=False),json.dumps(dc),dv,av,now,WF))
  c.execute('UPDATE workflow_published_version SET publishedVersionId=?,updatedAt=? WHERE workflowId=?',(av,now,WF))
  require(not c.execute('PRAGMA foreign_key_check').fetchall(),'Foreign key error')
  verify_saved(c,credential,project[0],av,dv,an,ac,dn,dc)
  c.commit()
 except BaseException:c.rollback();raise
 c.close()
 c=sqlite3.connect('file:'+str(DB)+'?mode=ro',uri=True);c.row_factory=sqlite3.Row
 verify_saved(c,credential,project[0],av,dv,an,ac,dn,dc)
 summary.update(activeVersionId=av,draftVersionId=dv,foreign_key_violations=0,backup=str(backup))
 (args.receipt_dir/'migration.json').write_text(json.dumps(summary,indent=2));print(json.dumps(summary));c.close()
if __name__=='__main__':main()
