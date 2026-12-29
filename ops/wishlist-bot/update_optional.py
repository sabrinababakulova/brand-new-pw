#!/usr/bin/env python3
"""Offline narrow update: optional media/links; no credential writes."""
if not __debug__:
 raise RuntimeError('Refusing optimized Python')
import argparse,copy,datetime,importlib.util,json,os,sqlite3,subprocess,uuid
from pathlib import Path
ROOT=Path(__file__).parent
DB=Path('/var/lib/docker/volumes/n8n_data/_data/database.sqlite')
WF='FvZTvVva9VmqMRQP'
def require(ok,message):
 if not ok:raise RuntimeError(message)
def transform(nodes):
 result=copy.deepcopy(nodes)
 for name in ['Classify Wishlist Message','Confirm Wishlist Result']:
  require(sum(n.get('name')==name for n in result)==1,'Missing or duplicate wishlist target node')
 byname={n['name']:n for n in result}
 byname['Classify Wishlist Message']['parameters']['jsCode']=(ROOT/'routing.cjs').read_text()+"\nreturn $input.all().map((item,i)=>({...item,json:{...item.json,wishlistRoute:classify(item.json.message)},pairedItem:{item:i}}));\n"
 byname['Confirm Wishlist Result']['parameters']['text']=(ROOT/'reply-expression.txt').read_text().strip()
 return result

def main():
 p=argparse.ArgumentParser();p.add_argument('--apply',action='store_true');p.add_argument('--run',type=Path,required=True);p.add_argument('--expected-active',required=True);p.add_argument('--expected-draft',required=True);args=p.parse_args()
 if args.apply:
  require(subprocess.check_output(['docker','inspect','n8n','--format','{{.State.Running}}'],text=True).strip()=='false','Stop n8n before updating SQLite')
  require(args.run.is_absolute() and not args.run.is_symlink() and args.run.is_dir() and args.run.stat().st_uid==0 and args.run.stat().st_mode&0o077==0,'Private root-owned run required')
 c=sqlite3.connect(str(DB) if args.apply else 'file:'+str(DB)+'?mode=ro',uri=not args.apply);c.row_factory=sqlite3.Row
 row=c.execute('SELECT * FROM workflow_entity WHERE id=?',(WF,)).fetchone();require(row is not None and row['active'],'Active workflow missing')
 require(row['activeVersionId']==args.expected_active and row['versionId']==args.expected_draft,'Workflow changed since approval')
 active=c.execute('SELECT * FROM workflow_history WHERE versionId=?',(row['activeVersionId'],)).fetchone();require(active is not None,'Missing active history')
 require(c.execute('SELECT publishedVersionId FROM workflow_published_version WHERE workflowId=?',(WF,)).fetchone()[0]==row['activeVersionId'],'Published pointer mismatch')
 require(not c.execute("SELECT 1 FROM execution_entity WHERE status IN ('new','running')").fetchone(),'Wait for in-flight executions')
 dn,an=transform(json.loads(row['nodes'])),transform(json.loads(active['nodes']))
 dc,ac=json.loads(row['connections']),json.loads(active['connections'])
 for nodes in [dn,an]:
  pub=next(n for n in nodes if n['name']=='Publish Telegram Wish')
  require(pub['parameters']['url']=='http://127.0.0.1:3086/internal/telegram','Unexpected ingress target')
  require(pub['credentials']['httpHeaderAuth']['id']=='wishlistIngestTelegramV1','Unexpected ingress credential')
 credential=c.execute('SELECT id,data FROM credentials_entity WHERE id=?',('wishlistIngestTelegramV1',)).fetchone();require(credential is not None,'Missing existing encrypted ingress credential')
 project=c.execute('SELECT projectId FROM shared_credentials WHERE credentialsId=?',(credential['id'],)).fetchone();require(project is not None,'Missing credential project')
 summary={'mode':'apply' if args.apply else 'dry-run','workflow':WF,'modified_nodes':['Classify Wishlist Message','Confirm Wishlist Result'],'credentials_changed':False,'connections_changed':False}
 if not args.apply:print(json.dumps(summary));return
 backup=args.run/'n8n-before-optional.sqlite';require(not backup.exists(),'Backup already exists')
 fd=os.open(backup,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600);os.close(fd);b=sqlite3.connect(backup);c.backup(b);b.close();os.chmod(backup,0o600)
 now=datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%d %H:%M:%S.%f')[:-3];av,dv=str(uuid.uuid4()),str(uuid.uuid4())
 spec=importlib.util.spec_from_file_location('wishlist_migrate_helper',ROOT/'migrate.py');require(spec is not None and spec.loader is not None,'Missing readback helper');helper=importlib.util.module_from_spec(spec);spec.loader.exec_module(helper)
 c.execute('PRAGMA foreign_keys=ON');c.execute('BEGIN IMMEDIATE')
 try:
  for v,nodes,conn,autosaved in [(av,an,active['connections'],False),(dv,dn,row['connections'],True)]:
   c.execute('INSERT INTO workflow_history(versionId,workflowId,authors,createdAt,updatedAt,nodes,connections,name,autosaved,description) VALUES(?,?,?,?,?,?,?,?,?,?)',(v,WF,'Hermes Agent',now,now,json.dumps(nodes,ensure_ascii=False),conn,row['name'],autosaved,row['description']))
  c.execute('UPDATE workflow_entity SET nodes=?,versionId=?,activeVersionId=?,versionCounter=versionCounter+1,updatedAt=? WHERE id=?',(json.dumps(dn,ensure_ascii=False),dv,av,now,WF))
  c.execute('UPDATE workflow_published_version SET publishedVersionId=?,updatedAt=? WHERE workflowId=?',(av,now,WF))
  require(not c.execute('PRAGMA foreign_key_check').fetchall(),'Foreign key error')
  helper.verify_saved(c,dict(credential),project[0],av,dv,an,ac,dn,dc);c.commit()
 except BaseException:c.rollback();raise
 c.close();c=sqlite3.connect('file:'+str(DB)+'?mode=ro',uri=True);c.row_factory=sqlite3.Row
 helper.verify_saved(c,dict(credential),project[0],av,dv,an,ac,dn,dc);c.close()
 summary.update(activeVersionId=av,draftVersionId=dv,foreign_key_violations=0,backup=str(backup))
 out=args.run/'optional-bot-receipt.json';fd=os.open(out,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
 with os.fdopen(fd,'w') as f:json.dump(summary,f,indent=2)
 print(json.dumps(summary))
if __name__=='__main__':main()
