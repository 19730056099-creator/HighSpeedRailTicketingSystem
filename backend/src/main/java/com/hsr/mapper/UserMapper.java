package com.hsr.mapper;

import com.hsr.model.UserRow;
import org.apache.ibatis.annotations.Param;

public interface UserMapper {

    UserRow findByUsername(@Param("username") String username);

    UserRow findById(@Param("id") Long id);

    void insert(UserRow user);
}
