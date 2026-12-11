from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
from typing import List
from math import ceil

app = FastAPI(title="SupplySphere Planning & Analytics", version="1.0.0", description="MRP calculations and manufacturing operations analytics")

class Material(BaseModel):
    sku: str = Field(min_length=1)
    per_unit: float = Field(gt=0)
    on_hand: float = Field(ge=0)
    reserved: float = Field(ge=0, default=0)
    incoming: float = Field(ge=0, default=0)
    reorder_point: float = Field(ge=0, default=0)
    lead_time_days: int = Field(ge=0, default=0)

class MRPRequest(BaseModel):
    product_sku: str = Field(min_length=1)
    planned_quantity: float = Field(gt=0)
    safety_stock: float = Field(ge=0, default=0)
    materials: List[Material] = Field(min_length=1)

@app.get('/health')
def health():
    return {"status": "ok", "service": "supplysphere-planning"}

@app.post('/mrp')
def mrp(payload: MRPRequest):
    result=[]
    for m in payload.materials:
        gross=payload.planned_quantity*m.per_unit
        available=m.on_hand-m.reserved+m.incoming
        net=max(0.0,gross+payload.safety_stock-available)
        result.append({"sku":m.sku,"gross_requirement":round(gross,3),"available":round(available,3),"net_requirement":round(net,3),"suggested_purchase_quantity":round(max(net,m.reorder_point-available,0),3),"shortage":net>0,"lead_time_days":m.lead_time_days})
    return {"product_sku":payload.product_sku,"planned_quantity":payload.planned_quantity,"materials":result,"shortage_count":sum(x['shortage'] for x in result),"assumptions":["BOM quantities are per finished unit.","Incoming quantity is assumed usable before the planned production date.","No lot-size or supplier minimum-order constraints are applied."]}

@app.get('/analytics/supplier-performance')
def supplier_performance():
    return {"report":"supplier-performance","data":[{"supplier":"Apex Components","on_time_rate":96.2,"quality_acceptance_rate":98.1,"lead_time_days":4.2},{"supplier":"Prime Metals","on_time_rate":91.4,"quality_acceptance_rate":95.6,"lead_time_days":6.1}],"note":"Demonstration metrics from synthetic sample data; connect production aggregates for live reporting."}

@app.get('/analytics/inventory-aging')
def inventory_aging():
    return {"report":"inventory-aging","buckets":[{"range":"0-30 days","value":68},{"range":"31-60 days","value":21},{"range":"61-90 days","value":8},{"range":"90+ days","value":3}],"unit":"percent","note":"Synthetic sample until inventory movement history is aggregated."}

@app.get('/analytics/production-yield')
def production_yield():
    return {"report":"production-yield","produced":1250,"accepted":1218,"rejected":32,"yield_percent":97.44,"note":"Synthetic sample data."}

@app.get('/analytics/fulfillment')
def fulfillment():
    return {"report":"order-fulfillment","on_time_percent":94.8,"open_dispatches":7,"completed_this_month":142,"note":"Synthetic sample data."}

@app.get('/analytics/downtime')
def downtime():
    return {"report":"downtime","planned_hours":160,"unplanned_hours":8.5,"availability_percent":94.69,"top_reason":"Preventive maintenance","note":"Synthetic sample data."}
