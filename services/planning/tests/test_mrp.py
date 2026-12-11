from fastapi.testclient import TestClient
from app.main import app
client=TestClient(app)
def test_mrp_net_requirement():
    r=client.post('/mrp',json={'product_sku':'FG-1','planned_quantity':10,'materials':[{'sku':'RM-1','per_unit':2,'on_hand':10,'reserved':2,'incoming':3}]})
    assert r.status_code==200
    assert r.json()['materials'][0]['gross_requirement']==20
    assert r.json()['materials'][0]['net_requirement']==9
    assert r.json()['shortage_count']==1
def test_mrp_rejects_negative_quantity():
    r=client.post('/mrp',json={'product_sku':'FG-1','planned_quantity':-1,'materials':[{'sku':'RM-1','per_unit':2,'on_hand':10}]})
    assert r.status_code==422
def test_health():
    assert client.get('/health').json()['status']=='ok'
