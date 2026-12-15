package com.hsr.mapper;

import com.hsr.model.PaxRow;
import org.apache.ibatis.annotations.Param;

import java.util.List;

public interface PaxMapper {

    List<PaxRow> findByOwner(@Param("ownerId") Long ownerId);

    PaxRow findById(@Param("id") Long id);

    void insert(PaxRow pax);

    void update(PaxRow pax);

    void deleteById(@Param("id") Long id);
}
